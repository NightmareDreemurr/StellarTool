using System;
using System.Diagnostics;
using System.Linq.Expressions;
using System.Reflection;
using HarmonyLib;

namespace StellarTool.Mod
{
    internal static class ReplayCabinetTelemetry
    {
        private const BindingFlags All = BindingFlags.Public | BindingFlags.NonPublic |
            BindingFlags.Instance | BindingFlags.Static;
        private static Func<bool[,,]> readButtons, readTouchDown, readTouchPush;
        private static Func<object, int> lane, touchArea, touchHoldArea;
        private static Func<int, long> musicTime;
        private static FieldInfo noteTimer, noteGap;
        private static int musicPlayer;

        internal static void Start(HarmonyLib.Harmony harmony, Func<string, Type> typeOf)
        {
            var notes = typeOf("Manager.NotesManager");
            noteTimer = notes.GetField("_stopwatch", All);
            noteGap = notes.GetField("_msecStartGap", All);
            var sound = typeOf("Manager.SoundManager");
            var start = sound.GetMethod("StartMusic", All, null, Type.EmptyTypes, null);
            harmony.Patch(start, postfix: new HarmonyMethod(typeof(ReplayCabinetTelemetry)
                .GetMethod(nameof(MusicStarted), All)));

            var controller = typeOf("Manager.SoundCtrl");
            var instance = typeOf("MAI2.Util.Singleton`1").MakeGenericType(controller)
                .GetProperty("Instance", All).GetGetMethod(true);
            var playTime = controller.GetMethod("GetPlayTiming", All, null, new[] { typeof(int) }, null);
            var player = Expression.Parameter(typeof(int), "player");
            musicPlayer = Convert.ToInt32(Enum.Parse(sound.GetNestedType("PlayerID", All), "Music"));
            musicTime = Expression.Lambda<Func<int, long>>(
                Expression.Call(Expression.Call(instance), playTime, player), player).Compile();
        }

        internal static void BindInput(Func<string, Type> typeOf)
        {
            var input = typeOf("Manager.InputManager");
            readButtons = ReadInputState(input, "GameButtonDown");
            readTouchDown = ReadInputState(input, "GamePanelDown");
            readTouchPush = ReadInputState(input, "GamePanelPush");
            var note = typeOf("Monitor.NoteBase");
            lane = ReadInt(note, note.GetProperty("ButtonId", All));
            touchArea = ReadTouchArea(typeOf("Monitor.TouchNoteB"));
            touchHoldArea = ReadTouchArea(typeOf("Monitor.TouchHoldC"));
        }

        private static Func<bool[,,]> ReadInputState(Type input, string field) =>
            Expression.Lambda<Func<bool[,,]>>(Expression.Field(null, input.GetField(field, All))).Compile();

        private static Func<object, int> ReadTouchArea(Type type)
        {
            if (type == null) return null;
            try { return ReadInt(type, CalibratedHitReader.Field(type, "TouchArea")); }
            catch (MissingFieldException) { return null; }
        }

        private static Func<object, int> ReadInt(Type type, MemberInfo member)
        {
            var note = Expression.Parameter(typeof(object), "note");
            return Expression.Lambda<Func<object, int>>(Expression.Convert(
                Expression.MakeMemberAccess(Expression.Convert(note, type), member), typeof(int)), note).Compile();
        }

        private static void MusicStarted()
        {
            try { Entry.ReplayMusicStarted(Stopwatch.GetTimestamp()); }
            catch { /* Optional timing data must not interrupt the game. */ }
        }

        internal static long MusicPosition()
        {
            try { return musicTime?.Invoke(musicPlayer) ?? -1; }
            catch { return -1; }
        }

        internal static double NotesPosition(double fallback)
        {
            if (noteTimer?.GetValue(null) is Stopwatch timer && noteGap?.GetValue(null) is float gap)
                return timer.ElapsedTicks * 1000.0 / Stopwatch.Frequency + gap;
            return fallback;
        }

        internal static int? HitSource(object note, int player, bool touch, bool holdHead)
        {
            try { return ReadHitSource(note, player, touch, holdHead); }
            catch { return null; }
        }

        private static int? ReadHitSource(object note, int player, bool touch, bool holdHead)
        {
            var touchDown = readTouchDown?.Invoke();
            if (lane == null || touchDown == null) return null;
            var button = lane(note);
            if (button < 0 || button >= 8) return null;
            if (!touch)
            {
                // Native playable TAP/HOLD checks short-circuit on the outer button.
                var buttons = readButtons?.Invoke();
                if (buttons == null) return null;
                if (buttons[0, player, button]) return button;
                return touchDown[0, player, button] ? button + 8 : (int?)null;
            }
            var readArea = holdHead ? touchHoldArea : touchArea;
            if (readArea == null) return null;
            int area;
            switch (readArea(note))
            {
                case 0: area = 8 + button; break;
                case 1: area = touchDown[0, player, 16] ? 16 : 17; break;
                case 2: area = 26 + button; break;
                case 3: area = button; break;
                case 4: area = 18 + button; break;
                default: return null;
            }
            return touchDown[0, player, area] ? area + 8 : (int?)null;
        }

        internal static ulong ActiveSensors(int player)
        {
            ulong mask = 0;
            var touchPush = readTouchPush?.Invoke();
            if (touchPush != null)
                for (int sensor = 0; sensor < 34; sensor++)
                    if (touchPush[0, player, sensor]) mask |= 1UL << sensor;
            return mask;
        }

        internal static int SlideSensor(int player, int sensor, int rotation)
        {
            if (sensor == 16 || sensor == 17)
            {
                var touchPush = readTouchPush?.Invoke();
                return touchPush == null ? sensor : touchPush[0, player, 16] ? 16 : 17;
            }
            int ring = sensor < 16 ? sensor / 8 * 8 : sensor < 26 ? 18 : 26;
            return ring + (sensor - ring + rotation) % 8;
        }
    }
}
