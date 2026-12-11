using System;
using System.Diagnostics;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using Microsoft.Win32.SafeHandles;

namespace StellarTool.Mod
{
    internal sealed class MaimollerReplayReader
    {
        internal const int QueueCapacity = 512;
        internal const int ReportTimeoutMs = 100;
        private const int ReportLength = 64;
        private const int RetryMs = 250;
        private const int IoPending = 997;
        private const uint GenericRead = 0x80000000;
        private const uint ShareReadWrite = 3;
        private const uint OpenExisting = 3;
        private const uint Overlapped = 0x40000000;

        private volatile bool running = true;
        internal readonly InputCaptureBuffer Buffer = new InputCaptureBuffer(QueueCapacity);

        internal MaimollerReplayReader(int player)
        {
            new Thread(() => Run(player)) { IsBackground = true, Name = "Stellar Maimoller Replay input" }.Start();
        }

        internal void Stop() => running = false;

        internal void DiscardEdges()
        {
            for (int i = 0; i < QueueCapacity && Buffer.TryDequeue(out _); i++) { }
        }

        internal static bool TryDecode(byte[] report, uint length, out int keys, out ulong sensors)
        {
            keys = 0;
            sensors = 0;
            if (length != ReportLength || report.Length < ReportLength || report[0] != 1) return false;
            keys = report[6];
            sensors = report[1] | ((ulong)report[2] << 8) | ((ulong)(report[3] & 3) << 16) |
                ((ulong)report[4] << 18) | ((ulong)report[5] << 26);
            return true;
        }

        private void Run(int player)
        {
            PlayerDevice source = null;
            while (running)
            {
                try
                {
                    source = source ?? PlayerDevice.Find(player);
                    string path = source?.GetPath();
                    if (path != null) ReadDevice(source, path);
                }
                catch (Exception)
                {
                    // Device/runtime compatibility failures leave game input available to Replay.
                    source = null;
                }
                Buffer.Publish(0, 0, 0, 0, false, Stopwatch.GetTimestamp());
                if (running) Thread.Sleep(RetryMs);
            }
        }

        private void ReadDevice(PlayerDevice source, string path)
        {
            long checkBindingAt = Stopwatch.GetTimestamp() + Stopwatch.Frequency / 4;
            ReadReports(path, ReportLength, () => running, (report, bytes, ticks) =>
            {
                if (!TryDecode(report, bytes, out int keys, out ulong sensors)) return false;
                if (ticks >= checkBindingAt)
                {
                    if (!string.Equals(path, source.GetPath(), StringComparison.OrdinalIgnoreCase)) return false;
                    checkBindingAt = ticks + Stopwatch.Frequency / 4;
                }
                Buffer.Publish(sensors, 0, keys, 0, true, ticks);
                return true;
            });
        }

        internal static void ReadReports(string path, int reportLength, Func<bool> running,
            Func<byte[], uint, long, bool> receive)
        {
            using (var handle = CreateFile(path, GenericRead, ShareReadWrite, IntPtr.Zero, OpenExisting, Overlapped, IntPtr.Zero))
            using (var completion = new EventWaitHandle(false, EventResetMode.ManualReset))
            {
                if (handle.IsInvalid) return;
                var report = new byte[reportLength];
                var operation = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(NativeOperation)));
                var pinned = GCHandle.Alloc(report, GCHandleType.Pinned);
                var clean = new NativeOperation { Event = completion.SafeWaitHandle.DangerousGetHandle() };
                var address = pinned.AddrOfPinnedObject();
                bool pending = false;
                try
                {
                    while (running())
                    {
                        completion.Reset();
                        Marshal.StructureToPtr(clean, operation, false);
                        if (!ReadFile(handle, address, (uint)reportLength, IntPtr.Zero, operation) &&
                            Marshal.GetLastWin32Error() != IoPending) return;
                        pending = true;
                        if (!GetOverlappedResultEx(handle, operation, out uint bytes, ReportTimeoutMs, false)) return;
                        pending = false;
                        if (!receive(report, bytes, Stopwatch.GetTimestamp())) return;
                    }
                }
                finally
                {
                    if (pending)
                    {
                        CancelIoEx(handle, operation);
                        GetOverlappedResult(handle, operation, out _, true);
                    }
                    pinned.Free();
                    Marshal.FreeHGlobal(operation);
                }
            }
        }

        internal sealed class PlayerDevice
        {
            private const string Section = "AquaMai.Mods.GameSystem.MaimollerIO.MaimollerIO";
            private const string NativeType = "AquaMai.Mods.GameSystem.MaimollerIO.Libs.MaimollerDeviceNative";
            private const BindingFlags Static = BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic;
            private const BindingFlags Instance = BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic;
            private readonly int player;
            private readonly FieldInfo devices, device;
            private readonly PropertyInfo path;

            private PlayerDevice(int player, FieldInfo devices, FieldInfo device, PropertyInfo path)
            {
                this.player = player;
                this.devices = devices;
                this.device = device;
                this.path = path;
            }

            internal static PlayerDevice Find(int player)
            {
                string side = player == 0 ? "1p" : "2p";
                foreach (var assembly in AppDomain.CurrentDomain.GetAssemblies())
                {
                    var section = assembly.GetType(Section, false);
                    var native = assembly.GetType(NativeType, false);
                    var devices = section?.GetField("_devices", Static);
                    var device = native?.GetField("_device", Instance);
                    var path = device?.FieldType.GetProperty("DevicePath", Instance);
                    if (devices == null || path?.PropertyType != typeof(string)) continue;
                    if (!(section.GetField("button" + side, Static)?.GetValue(null) is true) ||
                        !(section.GetField("touch" + side, Static)?.GetValue(null) is true)) continue;
                    return new PlayerDevice(player, devices, device, path);
                }
                return null;
            }

            internal string GetPath()
            {
                if (!(devices.GetValue(null) is Array players) || player >= players.Length) return null;
                var selected = players.GetValue(player);
                if (selected == null || !device.DeclaringType.IsInstanceOfType(selected)) return null;
                var hid = device.GetValue(selected);
                var value = hid == null ? null : path.GetValue(hid) as string;
                return value != null && value.StartsWith(@"\\?\hid#vid_0e8f&pid_1224&mi_00#", StringComparison.OrdinalIgnoreCase)
                    ? value : null;
            }
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct NativeOperation
        {
            internal IntPtr Internal, InternalHigh;
            internal uint Offset, OffsetHigh;
            internal IntPtr Event;
        }

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern SafeFileHandle CreateFile(string path, uint access, uint share, IntPtr security,
            uint disposition, uint flags, IntPtr template);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool ReadFile(SafeFileHandle handle, IntPtr buffer, uint length, IntPtr bytesRead, IntPtr operation);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool GetOverlappedResultEx(SafeFileHandle handle, IntPtr operation, out uint bytes,
            uint timeoutMs, bool alertable);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool GetOverlappedResult(SafeFileHandle handle, IntPtr operation, out uint bytes, bool wait);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool CancelIoEx(SafeFileHandle handle, IntPtr operation);
    }
}
