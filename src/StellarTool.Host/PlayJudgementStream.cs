using System.Net.WebSockets;
using System.Text.Json;
using System.Threading.Channels;

namespace StellarTool;

public sealed record PlayJudgementEvent(long Sequence,int NoteIndex,int Timing,int ScoreType,double GameTime,bool AutoPlay);
public sealed record PlayJudgementFrame(int SchemaVersion,string Source,bool Available,string? Session,long Epoch,long Sequence,long Overwritten,double Time,PlayJudgementEvent[] Events,int ProducerAgeMs=0);
public sealed record PlayJudgementPush(int SchemaVersion,string Source,bool Available,string? Session,long Epoch,long Sequence,long Overwritten,double Time,PlayJudgementEvent[] Events,long AgeMs);

public sealed class PlayJudgementStore {
 public const int MaxPayloadBytes=32768,MaxEvents=128,FreshMillis=750,MaxSubscribers=32;
 private const long JsSafeInteger=9007199254740991;
 private static readonly PlayJudgementFrame Empty=new(1,"game-judgement",false,null,0,0,0,0,[]);
 private readonly object gate=new();
 private readonly Func<long> now;
 private readonly HashSet<Channel<bool>> subscribers=[];
 private PlayJudgementFrame? latest;
 private long received;

 public PlayJudgementStore(Func<long>? monotonicMillis=null) => now=monotonicMillis??(()=>Environment.TickCount64);

 public void Put(PlayJudgementFrame? frame){
  if(frame is null||frame.SchemaVersion!=1||frame.Source!="game-judgement"||
     frame.Session is {Length:>128}||frame.Available&&string.IsNullOrWhiteSpace(frame.Session)||
     !ValidCounter(frame.Epoch)||!ValidCounter(frame.Sequence)||!ValidCounter(frame.Overwritten)||
     !double.IsFinite(frame.Time)||frame.ProducerAgeMs is <0 or >60000||
     frame.Events is null||frame.Events.Length>MaxEvents||!frame.Available&&frame.Events.Length!=0)
   throw new ArgumentException("Invalid play verdict frame");
  // Own an immutable event snapshot even if the caller later reuses the input array.
  var events=(PlayJudgementEvent[])frame.Events.Clone();
  long previous=0;
  foreach(var e in events){
   if(e is null||e.Sequence<=previous||e.Sequence>frame.Sequence||e.NoteIndex<0||
      e.Timing is <0 or >14||!double.IsFinite(e.GameTime))
    throw new ArgumentException("Invalid play verdict event");
   previous=e.Sequence;
  }
  lock(gate){
   var at=now();
   if(latest is {} old&&old.Session==frame.Session&&at-received<FreshMillis&&
      (frame.Epoch<old.Epoch||frame.Epoch==old.Epoch&&frame.Sequence<old.Sequence))return;
   latest=frame with {Events=events};received=at;
   foreach(var s in subscribers)s.Writer.TryWrite(true);
  }
 }

 private static bool ValidCounter(long value)=>value>=0&&value<=JsSafeInteger;

 public PlayJudgementPush Get(){
  lock(gate){
   var frame=latest??Empty;
   var age=latest is null?FreshMillis:Math.Max(0L,now()-received)+frame.ProducerAgeMs;
   var available=frame.Available&&age<FreshMillis;
   return new(frame.SchemaVersion,frame.Source,available,frame.Session,frame.Epoch,frame.Sequence,
    frame.Overwritten,frame.Time,available?(PlayJudgementEvent[])frame.Events.Clone():[],age);
  }
 }

 public Channel<bool>? Subscribe(){
  lock(gate){
   if(subscribers.Count>=MaxSubscribers)return null;
   var channel=Channel.CreateBounded<bool>(new BoundedChannelOptions(1){
    SingleReader=true,SingleWriter=false,FullMode=BoundedChannelFullMode.DropOldest,
    AllowSynchronousContinuations=false
   });
   subscribers.Add(channel);channel.Writer.TryWrite(true);return channel;
  }
 }
 public void Unsubscribe(Channel<bool> channel){
  lock(gate){subscribers.Remove(channel);channel.Writer.TryComplete();}
 }
}

public static class PlayJudgementWebSocket {
 internal static readonly JsonSerializerOptions Json=new(JsonSerializerDefaults.Web){MaxDepth=8};
 public static async Task Handle(HttpContext ctx,PlayJudgementStore store,CancellationToken stopping){
  if(!ctx.WebSockets.IsWebSocketRequest){ctx.Response.StatusCode=426;return;}
  var origin=ctx.Request.Headers.Origin.ToString();
  if(origin.Length!=0&&!string.Equals(origin,$"{ctx.Request.Scheme}://{ctx.Request.Host}",StringComparison.OrdinalIgnoreCase)){
   ctx.Response.StatusCode=403;return;
  }
  var channel=store.Subscribe();
  if(channel is null){ctx.Response.StatusCode=503;return;}
  try{
   using var socket=await ctx.WebSockets.AcceptWebSocketAsync();
   using var session=CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted,stopping);
   var receive=Watch(socket,session);
   try{
    var ready=channel.Reader.WaitToReadAsync(session.Token).AsTask();
    while(!session.IsCancellationRequested){
     using var timer=CancellationTokenSource.CreateLinkedTokenSource(session.Token);
     var heartbeat=Task.Delay(250,timer.Token);
     if(await Task.WhenAny(ready,heartbeat)==ready){
      timer.Cancel();
      if(!await ready)break;
      channel.Reader.TryRead(out _);
      ready=channel.Reader.WaitToReadAsync(session.Token).AsTask();
     }
     using var timeout=CancellationTokenSource.CreateLinkedTokenSource(session.Token);
     timeout.CancelAfter(250);
     var payload=JsonSerializer.SerializeToUtf8Bytes(store.Get(),Json);
     await socket.SendAsync(payload.AsMemory(),WebSocketMessageType.Text,true,timeout.Token);
    }
   }catch(Exception e)when(e is OperationCanceledException or WebSocketException or IOException){}
   finally{session.Cancel();await receive;}
  }finally{store.Unsubscribe(channel);}
 }
 private static async Task Watch(WebSocket socket,CancellationTokenSource session){
  try{await socket.ReceiveAsync(new byte[1].AsMemory(),session.Token);}
  catch(Exception e)when(e is OperationCanceledException or WebSocketException or IOException){}
  finally{session.Cancel();}
 }
}
