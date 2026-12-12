using System;
using System.Threading;

namespace StellarTool.Mod {
 public struct FastJudgeState {
  public string Session;
  public long Epoch,Sequence,Overwritten,Ticks;
  public bool Available;
  public double Time;
 }
 public struct FastJudgeItem {
  public FastJudgeState State;
  public ActualJudgeEvent Event;
 }
 // Single Unity-thread publisher, single worker reader. No game objects cross this boundary.
 public sealed class FastJudgeQueue {
  readonly FastJudgeItem[] ring;
  readonly int mask;
  int read,write,version;
  FastJudgeState latest;
  long dropped;
  public FastJudgeQueue(int capacity=256){
   if(capacity<2||(capacity&(capacity-1))!=0)throw new ArgumentException("Power of two required",nameof(capacity));
   ring=new FastJudgeItem[capacity];mask=capacity-1;
  }
  public long Dropped {get{return Interlocked.Read(ref dropped);}}
  public void Publish(FastJudgeState state){
   Interlocked.Increment(ref version);
   latest=state;
   Interlocked.Increment(ref version);
  }
  public bool Push(FastJudgeState state,ActualJudgeEvent verdict){
   int w=write,next=(w+1)&mask;
   if(next==Volatile.Read(ref read)){
    Interlocked.Increment(ref dropped);
    Publish(state);
    return false;
   }
   ring[w]=new FastJudgeItem{State=state,Event=verdict};
   Publish(state);
   Volatile.Write(ref write,next);
   return true;
  }
  public bool TryRead(out FastJudgeState state){
   for(int i=0;i<3;i++){
    int v=Volatile.Read(ref version);
    if(v==0||(v&1)!=0)continue;
    var copy=latest;
    Thread.MemoryBarrier();
    if(v==Volatile.Read(ref version)){state=copy;return true;}
   }
   state=default(FastJudgeState);return false;
  }
  public bool TryPop(out FastJudgeItem item){
   int r=read;
   if(r==Volatile.Read(ref write)){item=default(FastJudgeItem);return false;}
   item=ring[r];
   Volatile.Write(ref read,(r+1)&mask);
   return true;
  }
 }
}
