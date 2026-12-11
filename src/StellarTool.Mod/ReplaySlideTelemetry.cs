using System;
using System.Collections;
using System.Reflection;
using HarmonyLib;

namespace StellarTool.Mod
{
    internal static class ReplaySlideTelemetry
    {
        private const BindingFlags Instance = BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance;
        private static AccessTools.FieldRef<object, int> monitor, note, arrows;
        private static AccessTools.FieldRef<object, bool> ended;
        private static Func<object, object> fanAreas;
        private static AccessTools.FieldRef<object, int[]> fanIndices;
        private static AccessTools.FieldRef<object, float> offset;
        private static int checkingPlayer = -1, checkedSensor = -1;
        private static bool ready;

        internal static void Start(HarmonyLib.Harmony harmony, Func<string, Type> typeOf)
        {
            var root = typeOf("Monitor.SlideRoot");
            var fan = typeOf("Monitor.SlideFan");
            monitor = AccessTools.FieldRefAccess<int>(root, "MonitorIndex");
            note = AccessTools.FieldRefAccess<int>(root, "NoteIndex");
            arrows = AccessTools.FieldRefAccess<int>(root, "_dispLaneNum");
            ended = AccessTools.FieldRefAccess<bool>(root, "EndFlag");
            offset = AccessTools.FieldRefAccess<float>(root, "JudgeTimingDiffMsec");
            fanIndices = AccessTools.FieldRefAccess<int[]>(fan, "_hitIndex");
            var fanField = fan.GetField("_hitAreaList", Instance);
            var item = System.Linq.Expressions.Expression.Parameter(typeof(object), "item");
            fanAreas = System.Linq.Expressions.Expression.Lambda<Func<object, object>>(
                System.Linq.Expressions.Expression.Field(
                    System.Linq.Expressions.Expression.Convert(item, fan), fanField), item).Compile();

            void Patch(Type type, string method, string callback)
            {
                var original = type.GetMethod(method, Instance | BindingFlags.DeclaredOnly, null, Type.EmptyTypes, null)
                    ?? throw new MissingMethodException(type.FullName, method);
                var postfix = typeof(ReplaySlideTelemetry).GetMethod(callback, BindingFlags.NonPublic | BindingFlags.Static);
                harmony.Patch(original, postfix: new HarmonyMethod(postfix));
            }

            Patch(root, "GetDeleteArrowDistance", nameof(RootDistance));
            Patch(root, "NoteCheck", nameof(RootChecked));
            Patch(fan, "NoteCheck", nameof(FanChecked));
            Patch(root, "Judge", nameof(SlideJudged));

            var input = typeOf("Manager.InputManager");
            var panel = input.GetNestedType("TouchPanelArea", BindingFlags.Public);
            var rotate = input.GetMethod("ConvertTouchPanelRotatePush", BindingFlags.Public | BindingFlags.Static,
                null, new[] { typeof(int), panel, typeof(int) }, null);
            harmony.Patch(rotate, postfix: Hook(nameof(SensorChecked)));
            var rootCheck = root.GetMethod("CheckSlideTouch", Instance, null,
                new[] { typeof(int), typeof(bool) }, null);
            var fanCheck = fan.GetMethod("CheckSlideTouch", Instance, null,
                new[] { typeof(int), typeof(int), typeof(bool) }, null);
            harmony.Patch(rootCheck, prefix: Hook(nameof(RootBefore)), finalizer: Hook(nameof(SlideAfter)));
            harmony.Patch(fanCheck, prefix: Hook(nameof(FanBefore)), finalizer: Hook(nameof(SlideAfter)));
            ready = true;
        }

        private static HarmonyMethod Hook(string name) =>
            new HarmonyMethod(typeof(ReplaySlideTelemetry).GetMethod(name, BindingFlags.NonPublic | BindingFlags.Static));

        private static void RootBefore(object __instance, bool __1) => BeginCheck(__instance, __1);
        private static void FanBefore(object __instance, bool __2) => BeginCheck(__instance, __2);

        private static void BeginCheck(object slide, bool releasing)
        {
            checkingPlayer = !releasing && Recording(slide) ? monitor(slide) : -1;
            checkedSensor = -1;
        }

        private static void SensorChecked(int __0, object __1, int __2, bool __result)
        {
            if (__result && __0 == checkingPlayer && checkedSensor < 0)
            {
                int sensor = Convert.ToInt32(__1);
                if (sensor >= 0 && sensor < 34)
                    checkedSensor = ReplayCabinetTelemetry.SlideSensor(__0, sensor, __2);
            }
        }

        private static void SlideAfter(object __instance, bool __result, Exception __exception)
        {
            int player = checkingPlayer, sensor = checkedSensor;
            checkingPlayer = checkedSensor = -1;
            if (__exception == null && __result && player >= 0 && sensor >= 0)
                Entry.ReplaySlideHit(note(__instance), sensor + 8,
                    ReplayCabinetTelemetry.ActiveSensors(player) | (1UL << sensor));
        }

        private static void SlideJudged(object __instance, bool __result)
        {
            if (__result && Recording(__instance))
                Entry.ReplayHit(note(__instance), null, offset(__instance), false, replace: true);
        }

        private static bool Recording(object slide) => ready && Entry.IsReplayRecording &&
            Entry.IsReplayMonitor(monitor(slide));

        private static void RootDistance(object __instance, double __result)
        {
            if (!Recording(__instance) || ended(__instance)) return;
            // The human branch of SlideRoot.NoteCheck clears this many
            // consecutive arrows. It uses the native hit-area cursor and
            // distance, including connected segments and skipped hit areas.
            var total = arrows(__instance);
            var hidden = Math.Min(total, Math.Max(0, (int)((total + 1) * __result)));
            Entry.ReplaySlide(note(__instance), hidden, total, false);
        }

        private static void RootChecked(object __instance)
        {
            if (Recording(__instance) && ended(__instance))
                Entry.ReplaySlide(note(__instance), 0, arrows(__instance), true);
        }

        private static void FanChecked(object __instance)
        {
            if (!Recording(__instance)) return;
            var areas = (IList[])fanAreas(__instance);
            var cursors = fanIndices(__instance);
            float cleared = 1f;
            for (int i = 0; i < 3; i++)
                if (areas[i].Count > 0)
                    cleared = Math.Min(cleared, (float)cursors[i] / areas[i].Count);
            // Use the native cursors since the last NoteCheck can deactivate the whole fan.
            const int fanArrowCount = 11;
            Entry.ReplaySlide(note(__instance), (int)Math.Ceiling(cleared * fanArrowCount),
                fanArrowCount, ended(__instance));
        }
    }
}
