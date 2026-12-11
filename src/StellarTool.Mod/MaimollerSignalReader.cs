using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

namespace StellarTool.Mod
{
    internal sealed class MaimollerSignalReader
    {
        private const int RetryMs = 250;
        private volatile bool running = true;
        private ReplayTouchSignal current;

        internal MaimollerSignalReader(int player)
        {
            Start(player, "01");
            Start(player, "02");
        }

        private void Start(int player, string number) =>
            new Thread(() => Run(player, number)) {
                IsBackground = true, Name = "Stellar Maimoller MI_" + number
            }.Start();

        internal ReplayTouchSignal Begin(long ticks, long chart)
        {
            var track = new ReplayTouchSignal(ticks, chart);
            Volatile.Write(ref current, track);
            return track;
        }

        internal void Detach() => Volatile.Write(ref current, null);

        internal void Stop()
        {
            Detach();
            running = false;
        }

        private void Run(int player, string number)
        {
            bool states = number == "01";
            MaimollerReplayReader.PlayerDevice source = null;
            while (running)
            {
                try
                {
                    source = source ?? MaimollerReplayReader.PlayerDevice.Find(player);
                    string gamePath = source?.GetPath();
                    string signalPath = gamePath == null ? null : FindSignalInterface(gamePath, number);
                    if (signalPath != null)
                    {
                        long checkAt = Stopwatch.GetTimestamp() + Stopwatch.Frequency / 4;
                        MaimollerReplayReader.ReadReports(signalPath, 65, () => running, (report, bytes, ticks) =>
                        {
                            if (ticks >= checkAt)
                            {
                                if (!string.Equals(gamePath, source.GetPath(), StringComparison.OrdinalIgnoreCase)) return false;
                                checkAt = ticks + Stopwatch.Frequency / 4;
                            }
                            int kind = states ? ReplayTouchSignal.StateKind(report, bytes) : ReplayTouchSignal.ReportKind(report, bytes);
                            if (kind >= 0) Volatile.Read(ref current)?.Append(kind, report, ticks);
                            return true;
                        });
                    }
                }
                catch (Exception)
                {
                    source = null;
                }
                if (!states) Volatile.Read(ref current)?.MarkGap();
                if (running) Thread.Sleep(RetryMs);
            }
        }

        // Select the sibling interface of the device already assigned to this player by AquaMai.
        internal static string FindSignalInterface(string gamePath, string number)
        {
            string prefix = @"\\?\hid#vid_0e8f&pid_1224&mi_" + number + "#";
            HidD_GetHidGuid(out Guid hid);
            IntPtr set = SetupDiGetClassDevs(ref hid, IntPtr.Zero, IntPtr.Zero, 0x12);
            if (set == new IntPtr(-1)) return null;
            try
            {
                Guid selected = Guid.Empty;
                var candidates = new System.Collections.Generic.Dictionary<string, Guid>(StringComparer.OrdinalIgnoreCase);
                for (uint index = 0; ; index++)
                {
                    var item = new InterfaceData { Size = Marshal.SizeOf(typeof(InterfaceData)) };
                    if (!SetupDiEnumDeviceInterfaces(set, IntPtr.Zero, ref hid, index, ref item)) break;
                    var device = new DeviceData { Size = Marshal.SizeOf(typeof(DeviceData)) };
                    SetupDiGetDeviceInterfaceDetail(set, ref item, IntPtr.Zero, 0, out uint needed, ref device);
                    if (needed < 8 || needed > 8192) continue;
                    IntPtr detail = Marshal.AllocHGlobal((int)needed);
                    try
                    {
                        Marshal.WriteInt32(detail, IntPtr.Size == 8 ? 8 : 6);
                        if (!SetupDiGetDeviceInterfaceDetail(set, ref item, detail, needed, out _, ref device)) continue;
                        string path = Marshal.PtrToStringUni(IntPtr.Add(detail, 4));
                        if (string.Equals(path, gamePath, StringComparison.OrdinalIgnoreCase)) selected = Container(device.DevInst);
                        else if (path != null && path.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                            candidates[path] = Container(device.DevInst);
                    }
                    finally { Marshal.FreeHGlobal(detail); }
                }
                if (selected == Guid.Empty) return null;
                string match = null;
                foreach (var item in candidates)
                {
                    if (item.Value != selected) continue;
                    if (match != null) return null;
                    match = item.Key;
                }
                return match;
            }
            finally { SetupDiDestroyDeviceInfoList(set); }
        }

        private static Guid Container(uint node)
        {
            var key = new PropertyKey { Format = new Guid("8c7ed206-3f8a-4827-b3ab-ae9e1faefc6c"), Id = 2 };
            uint length = 16;
            return CM_Get_DevNode_PropertyW(node, ref key, out uint type, out Guid value, ref length, 0) == 0 &&
                type == 13 && length == 16 ? value : Guid.Empty;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct InterfaceData { internal int Size; internal Guid Class; internal uint Flags; internal IntPtr Reserved; }
        [StructLayout(LayoutKind.Sequential)]
        private struct DeviceData { internal int Size; internal Guid Class; internal uint DevInst; internal IntPtr Reserved; }
        [StructLayout(LayoutKind.Sequential)]
        private struct PropertyKey { internal Guid Format; internal uint Id; }

        [DllImport("hid.dll")]
        private static extern void HidD_GetHidGuid(out Guid value);
        [DllImport("setupapi.dll", CharSet = CharSet.Unicode)]
        private static extern IntPtr SetupDiGetClassDevs(ref Guid kind, IntPtr enumerator, IntPtr window, uint flags);
        [DllImport("setupapi.dll")]
        private static extern bool SetupDiEnumDeviceInterfaces(IntPtr set, IntPtr device, ref Guid kind, uint index, ref InterfaceData data);
        [DllImport("setupapi.dll", CharSet = CharSet.Unicode)]
        private static extern bool SetupDiGetDeviceInterfaceDetail(IntPtr set, ref InterfaceData item, IntPtr detail,
            uint size, out uint needed, ref DeviceData device);
        [DllImport("setupapi.dll")]
        private static extern bool SetupDiDestroyDeviceInfoList(IntPtr set);
        [DllImport("cfgmgr32.dll", ExactSpelling = true)]
        private static extern uint CM_Get_DevNode_PropertyW(uint node, ref PropertyKey key, out uint type,
            out Guid value, ref uint length, uint flags);
    }
}
