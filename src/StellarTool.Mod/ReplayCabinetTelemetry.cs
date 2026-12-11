using System;
using System.Linq.Expressions;
using System.Reflection;

namespace StellarTool.Mod
{
    internal static class ReplayCabinetTelemetry
    {
        private const BindingFlags All = BindingFlags.Public | BindingFlags.NonPublic |
            BindingFlags.Instance | BindingFlags.Static;
        private static Func<bool[,,]> readButtons, readTouchDown;
        private static Func<object, int> lane, touchArea, touchHoldArea;

        internal static void BindInput(Func<string, Type> typeOf)
        {
            var input = typeOf("Manager.InputManager");
            readButtons = ReadInputState(input, "GameButtonDown");
            readTouchDown = ReadInputState(input, "GamePanelDown");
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
            var area = CalibratedHitReader.Field(type, "TouchArea");
            return area == null ? null : ReadInt(type, area);
        }

        private static Func<object, int> ReadInt(Type type, MemberInfo member)
        {
            var note = Expression.Parameter(typeof(object), "note");
            return Expression.Lambda<Func<object, int>>(Expression.Convert(
                Expression.MakeMemberAccess(Expression.Convert(note, type), member), typeof(int)), note).Compile();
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

    }
}
