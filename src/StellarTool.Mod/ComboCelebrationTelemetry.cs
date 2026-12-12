using System;
using System.Reflection;
using HarmonyLib;

namespace StellarTool.Mod {
static class ComboCelebrationTelemetry {
 const BindingFlags Instance=BindingFlags.Instance|BindingFlags.Public|BindingFlags.NonPublic|BindingFlags.DeclaredOnly;
 static FieldInfo monitorIndex,resultType,fullComboPlus,allPerfectPlus,nativeDirector;
 static PropertyInfo activeSelf,directorTime;
 static object fullCombo,allPerfect;
 static int player;
 static Func<string> activePlaySession;
 static Action requestSample;
 static string session,kind;
 static object director;
 static double? timeMs;

 public static void Start(HarmonyLib.Harmony harmony,Assembly game,int selectedPlayer,Func<string> activeSession,Action publishSoon){
  var controller=game.GetType("Monitor.Game.GameResultEffectCtrl",true);
  var play=controller.GetMethod("Play",Instance,null,Type.EmptyTypes,null);
  monitorIndex=controller.GetField("_monitorIndex",Instance);
  resultType=controller.GetField("_resutType",Instance);
  fullComboPlus=controller.GetField("_fullComboPlusObj",Instance);
  allPerfectPlus=controller.GetField("_allPerfectPlusObj",Instance);
  nativeDirector=controller.GetField("_director",Instance);
  activeSelf=fullComboPlus?.FieldType.GetProperty("activeSelf");
  directorTime=nativeDirector?.FieldType.GetProperty("time");
  if(play?.ReturnType!=typeof(bool)||monitorIndex?.FieldType!=typeof(int)||resultType?.FieldType.IsEnum!=true||
   fullComboPlus?.FieldType!=allPerfectPlus?.FieldType||activeSelf?.PropertyType!=typeof(bool)||directorTime?.PropertyType!=typeof(double))
   throw new InvalidOperationException("GameResultEffectCtrl.Play contract unavailable");
  fullCombo=Enum.Parse(resultType.FieldType,"FullCombo");
  allPerfect=Enum.Parse(resultType.FieldType,"AllPerfect");
  player=selectedPlayer;
  activePlaySession=activeSession;
  requestSample=publishSoon;
  Reset();
  harmony.Patch(play,postfix:new HarmonyMethod(typeof(ComboCelebrationTelemetry).GetMethod(nameof(AfterPlay),BindingFlags.NonPublic|BindingFlags.Static)));
 }

 // Play has started the native director and selected its effect before this postfix runs.
 static void AfterPlay(object __instance,bool __result){
  if(!__result)return;
  try{
   var current=activePlaySession();
   if(current==null||session==current||(int)monitorIndex.GetValue(__instance)!=player)return;
   var effect=resultType.GetValue(__instance);
   var observed=Equals(effect,fullCombo)?"FC":Equals(effect,allPerfect)?"AP":null;
   if(observed==null)return;
   var plusNode=(observed=="FC"?fullComboPlus:allPerfectPlus).GetValue(__instance);
   if(plusNode!=null&&(bool)activeSelf.GetValue(plusNode,null))observed+="+";
   director=nativeDirector.GetValue(__instance);
   session=current;
   kind=observed;
   requestSample();
  }catch{}
 }

 public static string Snapshot(string playSession,bool playProcessActive,out double? elapsedMs){
  elapsedMs=null;
  if(session==null||session!=playSession)return null;
  if(!playProcessActive)director=null;
  if(director!=null){
   try{
    var nativeTime=(double)directorTime.GetValue(director,null)*1000.0;
    if(!double.IsNaN(nativeTime)&&!double.IsInfinity(nativeTime)&&nativeTime>=0)
     timeMs=Math.Max(timeMs??0,nativeTime);
   }catch{director=null;}
  }
  elapsedMs=timeMs;
  return kind;
 }
 public static void Reset(){session=null;kind=null;director=null;timeMs=null;}
}
}
