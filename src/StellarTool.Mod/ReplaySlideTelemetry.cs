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
        private static Func<object, object> fanArrows;
        private static Func<object, bool> active;
        private static bool ready;

        internal static void Start(HarmonyLib.Harmony harmony, Func<string, Type> typeOf)
        {
            var root = typeOf("Monitor.SlideRoot");
            var fan = typeOf("Monitor.SlideFan");
            monitor = AccessTools.FieldRefAccess<int>(root, "MonitorIndex");
            note = AccessTools.FieldRefAccess<int>(root, "NoteIndex");
            arrows = AccessTools.FieldRefAccess<int>(root, "_dispLaneNum");
            ended = AccessTools.FieldRefAccess<bool>(root, "EndFlag");
            var fanField = fan.GetField("_arrowPrefubs", Instance);
            var activeGetter = fanField.FieldType.GetElementType()
                .GetProperty("activeSelf", Instance).GetGetMethod();
            // Both types are Unity references at runtime. Avoid boxing or
            // reflection on every active fan arrow and every game frame.
            var item = System.Linq.Expressions.Expression.Parameter(typeof(object), "item");
            fanArrows = System.Linq.Expressions.Expression.Lambda<Func<object, object>>(
                System.Linq.Expressions.Expression.Field(
                    System.Linq.Expressions.Expression.Convert(item, fan), fanField), item).Compile();
            active = System.Linq.Expressions.Expression.Lambda<Func<object, bool>>(
                System.Linq.Expressions.Expression.Call(
                    System.Linq.Expressions.Expression.Convert(item, activeGetter.DeclaringType), activeGetter), item).Compile();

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
            ready = true;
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
            var objects = (IList)fanArrows(__instance);
            var hidden = 0;
            while (hidden < objects.Count && !active(objects[hidden])) hidden++;
            Entry.ReplaySlide(note(__instance), hidden, objects.Count, ended(__instance));
        }
    }
}
