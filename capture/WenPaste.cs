using System;
using System.Runtime.InteropServices;
public static class WenPaste {
    [DllImport("user32.dll")] static extern bool OpenClipboard(IntPtr h);
    [DllImport("user32.dll")] static extern bool CloseClipboard();
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern uint RegisterClipboardFormat(string name);
    [DllImport("user32.dll")] static extern IntPtr GetClipboardData(uint format);
    [DllImport("kernel32.dll")] static extern UIntPtr GlobalSize(IntPtr h);
    [DllImport("kernel32.dll")] static extern IntPtr GlobalLock(IntPtr h);
    [DllImport("kernel32.dll")] static extern bool GlobalUnlock(IntPtr h);
    static byte[] Read(uint format) {
        IntPtr h = GetClipboardData(format);
        if (h == IntPtr.Zero) return new byte[0];
        ulong n = GlobalSize(h).ToUInt64();
        if (n == 0 || n > 8388608) throw new Exception("Clipboard size invalid");
        IntPtr ptr = GlobalLock(h);
        if (ptr == IntPtr.Zero) throw new Exception("GlobalLock failed");
        try {
            byte[] bytes = new byte[(int)n];
            Marshal.Copy(ptr,bytes,0,(int)n);
            return bytes;
        } finally { GlobalUnlock(h); }
    }
    public static void Main(string[] args) {
        if (args.Length != 1 || args[0] != "--paste") return;
        uint htmlID = RegisterClipboardFormat("HTML Format");
        if (htmlID == 0 || !OpenClipboard(IntPtr.Zero)) throw new Exception("Clipboard busy");
        byte[] html, text;
        try { html = Read(htmlID); text = Read(13); }
        finally { CloseClipboard(); }
        Write(html,text);
    }
    public static void Write(byte[] html, byte[] text) {
        using (var stream = new System.IO.BinaryWriter(Console.OpenStandardOutput())) {
            stream.Write(html.Length);
            stream.Write(text.Length);
            stream.Write(html);
            stream.Write(text);
        }
    }
}
