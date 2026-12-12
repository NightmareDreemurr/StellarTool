using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Net;
using System.Text;
using System.Threading;

namespace StellarTool.Mod {
 internal sealed class FastJudgePublisher {
  const int FreshMs=300,HeartbeatMs=125,MaxBatch=64,MaxRecent=128;
  static readonly DateTime UnixEpoch=new DateTime(1970,1,1);
  readonly FastJudgeQueue queue=new FastJudgeQueue();
  readonly AutoResetEvent signal=new AutoResetEvent(false);
  readonly Thread sender;
  readonly string endpoint,token;
  volatile bool running=true;
  public FastJudgePublisher(string legacyEndpoint,string token){
   var original=new Uri(legacyEndpoint);
   if(!original.IsLoopback||original.Scheme!="http")throw new ArgumentException("Bridge must use loopback HTTP");
   endpoint=new UriBuilder(original){Path="/api/play-ingest",Query="",Fragment=""}.Uri.AbsoluteUri;
   this.token=token;
   sender=new Thread(Loop){IsBackground=true,Name="Stellar judgement push publisher"};sender.Start();
  }
  public void Publish(FastJudgeState state,bool wake){queue.Publish(state);if(wake)signal.Set();}
  public void Push(FastJudgeState state,ActualJudgeEvent verdict){queue.Push(state,verdict);signal.Set();}
  // No join or I/O on the game thread, even during teardown.
  public void Stop(){running=false;signal.Set();}
  static double Elapsed(long now,long then){return Math.Max(0,(now-then)*1000.0/Stopwatch.Frequency);}
  static bool Same(FastJudgeState a,FastJudgeState b){return a.Epoch==b.Epoch&&a.Session==b.Session&&a.Available==b.Available;}
  void Loop(){
   long lastSent=0,lastDrops=0;int retryMs=0;bool first=true;
   FastJudgeState prior=default(FastJudgeState);
   var pending=new List<FastJudgeItem>(MaxBatch);
   var recent=new List<FastJudgeItem>(MaxRecent+MaxBatch);
   while(running){
    if(retryMs!=0){Thread.Sleep(retryMs);if(!running)break;}
    FastJudgeState sample;
    if(!queue.TryRead(out sample)){signal.WaitOne(20);continue;}
    long now;
    var currentDrops=queue.Dropped;
    bool reset=first||currentDrops!=lastDrops||!Same(prior,sample);
    FastJudgeItem item;
    pending.Clear();
    while(pending.Count<MaxBatch&&queue.TryPop(out item)){
     pending.Add(item);
    }
    // A transition can race the queue drain. Re-read before packet creation and
    // discard notices tagged with the previous session/epoch, never relabel.
    FastJudgeState immediate;
    if(queue.TryRead(out immediate))sample=immediate;
    else if(pending.Count!=0&&pending[pending.Count-1].State.Ticks>sample.Ticks)sample=pending[pending.Count-1].State;
    reset=reset||!Same(prior,sample);
    now=Stopwatch.GetTimestamp();
    var age=Elapsed(now,sample.Ticks);
    bool available=sample.Available&&age<FreshMs;
    var untilHeartbeat=HeartbeatMs-Elapsed(now,lastSent);
    if(!reset&&pending.Count==0&&untilHeartbeat>0){signal.WaitOne((int)Math.Ceiling(untilHeartbeat));continue;}
    // Relay keeps its latest frame, so every send carries a bounded recent
    // overlap. Short bursts can coalesce at the relay without losing notes.
    // Browser uses the shared event sequence to render each verdict only once.
    if(!available)recent.Clear();
    else {
     for(int i=recent.Count-1;i>=0;i--){
      var old=recent[i];
      if(!Same(old.State,sample)||Elapsed(now,old.State.Ticks)>=FreshMs)recent.RemoveAt(i);
     }
     for(int i=0;i<pending.Count;i++){
      var packet=pending[i];
      if(!Same(packet.State,sample)||packet.Event.Sequence>sample.Sequence||Elapsed(now,packet.State.Ticks)>=FreshMs)continue;
      recent.Add(packet);
     }
     if(recent.Count>MaxRecent)recent.RemoveRange(0,recent.Count-MaxRecent);
    }
    var events=new List<object>(recent.Count);
    for(int i=0;i<recent.Count;i++){
     var e=recent[i].Event;
     events.Add(new{sequence=e.Sequence,noteIndex=e.NoteIndex,timing=e.Timing,scoreType=e.ScoreType,gameTime=e.GameTime,autoPlay=e.AutoPlay});
    }
    try{
     byte[] bytes=Encoding.UTF8.GetBytes(Json.Write(new{
      schemaVersion=1,source="game-judgement",available,session=sample.Session,epoch=sample.Epoch,
      sequence=sample.Sequence,overwritten=sample.Overwritten+currentDrops,events,time=sample.Time,
      producerAgeMs=(int)Math.Min(age,FreshMs),sentAtUtcMs=(long)(DateTime.UtcNow-UnixEpoch).TotalMilliseconds,reset
     }));
     var request=(HttpWebRequest)WebRequest.Create(endpoint);
     request.Method="POST";request.ContentType="application/json";request.Headers["X-Stellar-Token"]=token;
     request.Timeout=200;request.ReadWriteTimeout=200;request.Proxy=null;request.AllowAutoRedirect=false;request.KeepAlive=true;request.ContentLength=bytes.Length;
     using(var stream=request.GetRequestStream())stream.Write(bytes,0,bytes.Length);
     using(var response=request.GetResponse()){}
     prior=sample;lastSent=now;lastDrops=currentDrops;first=false;retryMs=0;
    }catch(WebException e){
     // An older host may not implement this optional fast path. Legacy remains intact.
     using(var response=e.Response as HttpWebResponse){retryMs=response!=null&&(response.StatusCode==HttpStatusCode.NotFound||response.StatusCode==HttpStatusCode.MethodNotAllowed)?5000:250;}
     first=true;
    }catch{first=true;retryMs=40;}
   }
  }
 }
}
