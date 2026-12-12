using StellarTool;

namespace StellarTool.Tests;

static class PlayJudgementTests {
 public static void Run(){
  static void Check(bool b,string name){if(!b)throw new Exception(name);}
  static PlayJudgementFrame Frame(long sequence,long epoch=1,string session="one",int age=0)=>
   new(1,"game-judgement",true,session,epoch,sequence,0,10,
    [new(sequence,3,7,0,10,false)],age);
  long time=10;
  var store=new PlayJudgementStore(()=>time);
  Check(!store.Get().Available,"initial unavailable");
  var channel=store.Subscribe()!;
  Check(channel.Reader.TryRead(out _),"new subscriber signalled");
  store.Put(Frame(1));store.Put(Frame(2));
  Check(channel.Reader.TryRead(out _)&&!channel.Reader.TryRead(out _),"latest-only bounded subscribers");
  Check(store.Get().Sequence==2&&store.Get().Events.Single().Sequence==2,"rolling verdict relayed");
  store.Put(Frame(1));Check(store.Get().Sequence==2,"no rollback within fresh session");
  store.Put(Frame(1,2));Check(store.Get().Epoch==2&&store.Get().Sequence==1,"new epoch");
  store.Put(Frame(3,1,"two",30));time+=40;
  Check(store.Get().Session=="two"&&store.Get().AgeMs==70,"producer and host ages combined");
  time+=680;Check(!store.Get().Available&&store.Get().Events.Length==0,"stale suppresses old verdicts");
  var copy=Frame(4);store.Put(copy);copy.Events[0]=new(1,0,0,0,0,false);
  Check(store.Get().Events[0].Sequence==4,"owned frame snapshot");
  store.Put(Frame(4) with {Available=false,Events=[]});
  Check(!store.Get().Available,"explicit phase unavailable");
  try{store.Put(Frame(4) with {Events=[new(4,1,15,0,12,false)]});throw new Exception("invalid verdict accepted");}
  catch(ArgumentException){}
  try{store.Put(Frame(4) with {Events=[new(4,1,7,0,12,false),new(4,1,7,0,12,false)]});throw new Exception("duplicate event accepted");}
  catch(ArgumentException){}
  var subs=new List<System.Threading.Channels.Channel<bool>>{channel};
  for(var i=1;i<PlayJudgementStore.MaxSubscribers;i++)subs.Add(store.Subscribe()!);
  Check(subs.All(s=>s is not null)&&store.Subscribe() is null,"bounded connections");
  foreach(var sub in subs)store.Unsubscribe(sub);
  Check(store.Subscribe()!=null,"connection slot returned");
  Console.WriteLine("Play judgement store tests passed.");
 }
}
