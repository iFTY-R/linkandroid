/** 内嵌到同一 WinForms 消息循环，视角、输入和原有键鼠绑定始终核对同一个 scrcpy 窗口。 */
export const fpsNative = String.raw`
public sealed partial class MirrorKeys {
    const int FpsCommand = 0x8001;
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr handle, int msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr window, ref Point point);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr hwnd, uint type);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);

    // 不参与焦点、任务栏或鼠标命中，鼠标键仍由镜像窗口处理。
    sealed class Reticle : Form {
        public Reticle() {
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            TopMost = true;
            StartPosition = FormStartPosition.Manual;
            ClientSize = new System.Drawing.Size(25, 25);
            BackColor = TransparencyKey = System.Drawing.Color.Magenta;
        }
        protected override bool ShowWithoutActivation { get { return true; } }
        protected override CreateParams CreateParams {
            get {
                CreateParams p = base.CreateParams;
                p.ExStyle |= 0x08000000 | 0x00080000 | 0x20; // NOACTIVATE, LAYERED, TRANSPARENT
                return p;
            }
        }
        protected override void OnPaint(PaintEventArgs e) {
            using (var outline = new System.Drawing.Pen(System.Drawing.Color.Black, 3)) {
                e.Graphics.DrawLine(outline, 2, 12, 22, 12);
                e.Graphics.DrawLine(outline, 12, 2, 12, 22);
            }
            e.Graphics.DrawLine(System.Drawing.Pens.Cyan, 2, 12, 22, 12);
            e.Graphics.DrawLine(System.Drawing.Pens.Cyan, 12, 2, 12, 22);
        }
    }

    sealed class CompositionBox : TextBox {
        public bool Composing;
        protected override void WndProc(ref Message message) {
            // 输入法组词期间 Enter / Esc 先交给候选框，避免把拼音误发到手机。
            if (message.Msg == 0x010D) Composing = true;
            if (message.Msg == 0x010E) Composing = false;
            base.WndProc(ref message);
        }
    }

    bool fps, showReticle, allowInput, enterBound, escapeBound;
    bool[] fpsOnly;
    Reticle reticle;
    Form editor;
    CompositionBox field;
    IntPtr captured;
    Point center;

    // 管道读取不占用 UI 线程。只有消息循环能变更捕获状态和操作窗口。
    void Listen() {
        IntPtr handle = Handle;
        System.Threading.ThreadPool.QueueUserWorkItem(delegate {
            try {
                string line;
                while ((line = Console.ReadLine()) != null) {
                    int command;
                    if (!Int32.TryParse(line, out command) || command < 0 || command > 3) continue;
                    if (!PostMessage(handle, FpsCommand, new IntPtr(command), IntPtr.Zero)) return;
                }
            } catch (System.IO.IOException) {}
            PostMessage(handle, FpsCommand, new IntPtr(-1), IntPtr.Zero);
        });
    }

    void StopCapture() {
        if (!fps) return;
        fps = false;
        for (int i = 0; i < keys.Length; i++)
            if (fpsOnly[i] && keys[i] > 2) Bind(i, false);
        if (reticle != null) reticle.Hide();
        if (enterBound) UnregisterHotKey(Handle, keys.Length);
        if (escapeBound) UnregisterHotKey(Handle, keys.Length + 1);
        enterBound = escapeBound = false;
    }

    void AbortCapture() {
        StopCapture();
        Console.WriteLine("blur");
    }

    void StartCapture() {
        if (editor != null) return;
        if (!Active()) { AbortCapture(); return; }
        if (!fps) {
            captured = window;
            fps = true;
            // 已绑定的 Enter / Esc 同样在 WndProc 中分流，退出后恢复原来的绑定。
            if (allowInput) enterBound = RegisterHotKey(Handle, keys.Length, NoRepeat, 13);
            escapeBound = RegisterHotKey(Handle, keys.Length + 1, NoRepeat, 27);
            if (showReticle && reticle == null) reticle = new Reticle();
        }
        SampleView(true);
        if (fps) sample.Start();
    }

    void SampleView(bool reset) {
        Rect rect;
        Point cursor;
        if (window != captured || !GetClientRect(window, out rect) || rect.right <= 0 || rect.bottom <= 0 ||
            !GetCursorPos(out cursor)) { AbortCapture(); return; }
        Point next = new Point { x = rect.right / 2, y = rect.bottom / 2 };
        if (!ClientToScreen(window, ref next)) { AbortCapture(); return; }
        // 镜像移动、缩放以及重新进入时丢弃前一个坐标，避免误算成视角位移。
        if (reset || center.x != next.x || center.y != next.y) {
            center = next;
            if (reticle != null) {
                reticle.Location = new System.Drawing.Point(center.x - 12, center.y - 12);
                if (!reticle.Visible) reticle.Show();
            }
            reset = true;
        }
        int dx = cursor.x - center.x, dy = cursor.y - center.y;
        if (dx == 0 && dy == 0) return;
        // 窗口中心可能被拖出桌面或进入显示器之间的空隙。系统会夹住光标，继续采样会造成持续漂移。
        if (!System.Windows.Forms.Screen.FromPoint(new System.Drawing.Point(center.x, center.y))
                .Bounds.Contains(center.x, center.y) || !SetCursorPos(center.x, center.y)) {
            AbortCapture();
            return;
        }
        if (!reset) Console.WriteLine("fps:move:{0}:{1}:{2}:{3}", dx, dy, rect.right, rect.bottom);
    }

    void BeginInput() {
        StopCapture();
        var bounds = System.Windows.Forms.Screen.FromPoint(new System.Drawing.Point(center.x, center.y)).WorkingArea;
        editor = new Form {
            FormBorderStyle = FormBorderStyle.FixedToolWindow, ShowInTaskbar = false, TopMost = true,
            StartPosition = FormStartPosition.Manual, Text = "LinkAndroid   ·   Enter ↵    Esc ×",
            Location = new System.Drawing.Point(
                Math.Max(bounds.Left, Math.Min(bounds.Right - 360, center.x - 170)),
                Math.Max(bounds.Top, Math.Min(bounds.Bottom - 80, center.y - 25)))
        };
        field = new CompositionBox { Dock = DockStyle.Fill };
        editor.ClientSize = new System.Drawing.Size(340, field.PreferredHeight);
        editor.Controls.Add(field);
        field.KeyDown += delegate(object sender, KeyEventArgs args) {
            if (field.Composing || (args.KeyCode != Keys.Return && args.KeyCode != Keys.Escape)) return;
            args.SuppressKeyPress = true;
            if (args.KeyCode == Keys.Escape || field.TextLength == 0) {
                FinishInput(true);
                return;
            }
            if (field.ReadOnly) return;
            field.ReadOnly = true;
            editor.Text = "LinkAndroid   ·   …";
            Console.WriteLine("fps:text:" + Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(field.Text)));
        };
        editor.Deactivate += delegate { FinishInput(false); };
        Console.WriteLine("fps:pause");
        Refresh();
        editor.Show();
        if (editor != null) {
            editor.Activate();
            field.Focus();
        }
    }

    // 主屏粘贴需要回读确认。失败保留草稿，避免丢字或自动重复发送。
    void InputResult(bool sent) {
        if (editor == null || !field.ReadOnly) return;
        if (sent) { FinishInput(true); return; }
        field.ReadOnly = false;
        bool chinese = System.Globalization.CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "zh";
        editor.Text = chinese ? "未确认发送结果，请检查手机输入框   ·   Esc ×" : "Check text on phone   ·   Esc ×";
    }

    void FinishInput(bool restore) {
        if (editor == null) return;
        Form previous = editor;
        editor = null;
        field = null;
        // 用户切到其他程序时不抢回前台。只允许恢复到进入输入框时的原镜像。
        int pid;
        if (restore && !target.HasExited && GetWindowThreadProcessId(captured, out pid) != 0 && pid == target.Id)
            SetForegroundWindow(GetAncestor(captured, 2));
        previous.Dispose();
        if (restore && Active() && window == captured) {
            StartCapture();
            if (fps) Console.WriteLine("fps:resume");
        } else AbortCapture();
        Refresh();
    }
}
`
