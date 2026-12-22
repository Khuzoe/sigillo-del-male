using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Khuzoe Chronicle")]
[assembly: AssemblyProduct("Khuzoe Chronicle")]
[assembly: AssemblyVersion("0.1.0.0")]

namespace Khuzoe {
    // Keep the command line free of user data. The server issues a new URL
    // after binding to the loopback interface and accepts shutdown via stdin.
    public sealed class Server : IDisposable {
        private readonly Process child;
        public volatile string Dashboard;
        public volatile string Problem;

        public static bool IsDashboard(string value) {
            return value != null && Regex.IsMatch(value, @"\Ahttp://127\.0\.0\.1:47842/#[a-f0-9]{64}\z");
        }

        public static string FindNode() {
            string path = Environment.GetEnvironmentVariable("PATH") ?? "";
            foreach (string folder in path.Split(';')) {
                string root = folder.Trim().Trim('"');
                if (!Regex.IsMatch(root, @"^[A-Za-z]:[\\/]")) continue;
                string candidate = Path.Combine(root, "node.exe");
                if (File.Exists(candidate)) return candidate;
            }
            throw new FileNotFoundException("Installa Node.js 22.14 o superiore e riavvia Chronicle.");
        }

        public Server(string directory) {
            if (!File.Exists(Path.Combine(directory, "server.mjs")))
                throw new FileNotFoundException("Lascia l'applicazione nella cartella chronicle, accanto a server.mjs.");
            string node = FindNode();
            FileVersionInfo version = FileVersionInfo.GetVersionInfo(node);
            if (version.FileMajorPart < 22 || (version.FileMajorPart == 22 && version.FileMinorPart < 14))
                throw new FileNotFoundException("Aggiorna Node.js alla versione 22.14 o superiore.");
            child = new Process {
                StartInfo = new ProcessStartInfo(node, "server.mjs --desktop") {
                    WorkingDirectory = directory, UseShellExecute = false, CreateNoWindow = true,
                    RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true
                }
            };
            // Never log stdout, stderr or the transient dashboard fragment.
            child.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e) {
                if (Dashboard == null && IsDashboard(e.Data)) Dashboard = e.Data;
            };
            child.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e) {
                string line = e.Data ?? "";
                if (line.Contains("EADDRINUSE"))
                    Problem = "La porta locale 47842 è occupata. Chiudi eventuali altre copie del server e riprova.";
                else if (line.Contains("MODULE_NOT_FOUND"))
                    Problem = "Mancano dei componenti. Esegui npm.cmd run setup nella cartella chronicle.";
                else if (line.Contains("EACCES") || line.Contains("EPERM"))
                    Problem = "Accesso negato. Verifica le autorizzazioni della cartella e della porta locale.";
            };
            try {
                child.Start();
                child.BeginOutputReadLine();
                child.BeginErrorReadLine();
            } catch {
                Dispose();
                throw;
            }
        }

        public bool Stopped {
            get {
                if (!child.HasExited) return false;
                child.WaitForExit(); // Flush the final redirected diagnostic.
                return true;
            }
        }

        public void Stop() {
            try { child.StandardInput.Close(); } // EOF also works if this process crashes.
            catch (IOException) {}
            catch (InvalidOperationException) {}
        }

        public void Dispose() {
            Stop();
            child.Dispose();
        }
    }

    internal sealed class Chronicle : ApplicationContext {
        private const string Name = "Khuzoe Chronicle";
        private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
        private static readonly string Command = "\"" + Application.ExecutablePath + "\" --tray";
        private readonly EventWaitHandle openSignal;
        private readonly NotifyIcon tray = new NotifyIcon();
        private readonly ContextMenuStrip menu = new ContextMenuStrip();
        private readonly ToolStripMenuItem open = new ToolStripMenuItem("Apri Chronicle");
        private readonly ToolStripMenuItem startup = new ToolStripMenuItem("Avvia con Windows");
        private readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer { Interval = 200 };
        private readonly Stopwatch elapsed = new Stopwatch();
        private Server server;
        private bool launch, ready, quitting, warned;

        [STAThread]
        private static void Main(string[] args) {
            bool silent = Array.IndexOf(args, "--tray") >= 0;
            // Creating the event first makes concurrent double-clicks safe.
            using (var signal = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\KhuzoeChronicle.Open"))
            using (var instance = new Mutex(false, @"Local\KhuzoeChronicle.Desktop")) {
                bool first;
                try { first = instance.WaitOne(0); }
                catch (AbandonedMutexException) { first = true; }
                if (!first) { if (!silent) signal.Set(); return; }
                try {
                    Application.EnableVisualStyles();
                    Application.SetCompatibleTextRenderingDefault(false);
                    Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
                    using (var app = new Chronicle(signal, !silent)) Application.Run(app);
                } catch {
                    Error("Avvio interrotto. Verifica la cartella di Chronicle e le dipendenze di Node.js.");
                } finally { instance.ReleaseMutex(); }
            }
        }

        private static void Error(string text) {
            MessageBox.Show(text, Name, MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }

        private Chronicle(EventWaitHandle signal, bool show) {
            openSignal = signal;
            open.Click += delegate { RequestOpen(); };
            menu.Items.Add(open);
            menu.Items.Add(startup);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Arresta ed esci", null, delegate { Quit(); });
            startup.Click += delegate { ToggleStartup(); };
            ReadStartup();
            tray.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            tray.ContextMenuStrip = menu;
            tray.DoubleClick += delegate { RequestOpen(); };
            tray.Text = Name;
            tray.Visible = true;
            timer.Tick += delegate { Tick(); };
            timer.Start();
            Start(show);
        }

        private void ReadStartup() {
            try {
                using (var key = Registry.CurrentUser.OpenSubKey(RunKey))
                    startup.Checked = key != null && String.Equals(key.GetValue(Name) as string, Command,
                        StringComparison.OrdinalIgnoreCase);
            } catch { startup.Enabled = false; }
        }

        private void ToggleStartup() {
            try {
                using (var key = Registry.CurrentUser.CreateSubKey(RunKey)) {
                    if (startup.Checked) key.DeleteValue(Name, false);
                    else key.SetValue(Name, Command, RegistryValueKind.String);
                }
            } catch { Error("Windows non ha consentito la modifica dell'avvio automatico."); }
            ReadStartup();
        }

        private void Failed(string message) {
            bool requested = launch;
            if (server != null) server.Dispose();
            server = null;
            ready = launch = false;
            tray.Text = Name + " · Server fermo";
            open.Text = "Riavvia Chronicle";
            open.Enabled = true;
            if (requested) Error(message);
            else tray.ShowBalloonTip(10000, Name, message + " Fai doppio clic per riavviare.", ToolTipIcon.Error);
        }

        private void Start(bool show) {
            launch = show;
            warned = false;
            open.Text = "Apri Chronicle";
            tray.Text = Name + " · Avvio in corso";
            elapsed.Restart();
            try { server = new Server(AppDomain.CurrentDomain.BaseDirectory); }
            catch (FileNotFoundException e) { Failed(e.Message); }
            catch { Failed("Impossibile avviare il server. Controlla l'installazione di Node.js."); }
        }

        private void RequestOpen() {
            if (quitting) return;
            if (server == null) Start(true);
            else launch = true;
        }

        private void Tick() {
            if (openSignal.WaitOne(0)) RequestOpen();
            if (server == null) return;
            if (server.Stopped) {
                if (quitting) ExitThread();
                else Failed(server.Problem ?? "Il server si è arrestato. Dopo il riavvio controlla le registrazioni da recuperare.");
                return;
            }
            if (quitting || server.Dashboard == null) {
                if (!warned && elapsed.Elapsed.TotalSeconds > 30) {
                    warned = true;
                    string message = quitting ? "Attendo la chiusura del server per preservare i dati." :
                        "Il server sta ancora partendo. Controlla le dipendenze di Node.js se l'attesa continua.";
                    tray.ShowBalloonTip(8000, Name, message, ToolTipIcon.Info);
                }
                return;
            }
            if (!ready) {
                ready = true;
                tray.Text = Name + " · Attivo";
            }
            if (launch) {
                launch = false;
                Browse(server.Dashboard);
            }
        }

        private static void Browse(string url) {
            if (!Server.IsDashboard(url)) return;
            foreach (var location in new [] { Environment.SpecialFolder.ProgramFilesX86, Environment.SpecialFolder.ProgramFiles }) {
                string folder = Environment.GetFolderPath(location);
                if (String.IsNullOrEmpty(folder)) continue;
                string edge = Path.Combine(folder, @"Microsoft\Edge\Application\msedge.exe");
                if (!File.Exists(edge)) continue;
                try {
                    using (Process.Start(new ProcessStartInfo(edge, "--app=" + url) { UseShellExecute = false })) {}
                    return;
                } catch { break; }
            }
            try { using (Process.Start(new ProcessStartInfo(url) { UseShellExecute = true })) {} }
            catch { Error("Impossibile aprire Chronicle. Verifica il browser predefinito."); }
        }

        private void Quit() {
            if (quitting) return;
            quitting = true;
            if (server == null) { ExitThread(); return; }
            open.Enabled = false;
            warned = false;
            tray.Text = Name + " · Arresto in corso";
            elapsed.Restart();
            server.Stop();
        }

        protected override void Dispose(bool disposing) {
            if (disposing) {
                timer.Dispose();
                if (server != null) server.Dispose();
                tray.Visible = false;
                tray.Icon.Dispose();
                tray.Dispose();
                menu.Dispose();
            }
            base.Dispose(disposing);
        }
    }
}
