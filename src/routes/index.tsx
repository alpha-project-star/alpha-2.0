import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { AlphaOrb } from "../components/AlphaOrb";
import { LiveTranscript } from "../components/LiveTranscript";
import { recognizer, prepareUtterance, speakWith, stopSpeaking, speakingState } from "../lib/voice";
import { parseIntent } from "../lib/voice-router";
import { sendChat } from "../lib/alpha.functions";
import { alphaStore, uid, useAlpha } from "../lib/alpha-store";
import {
  Briefcase,
  CircleHelp,
  Clock,
  Settings as SettingsIcon,
  MessageSquare,
  NotebookPen,
  Wallet,
  ImageIcon,
  Bell,
  Map,
  Brain,
  Eye,
  EyeOff,
} from "lucide-react";
import { startEye, stopEye, subscribeActive as subEyeActive } from "../lib/vision-stream";
import { captureLiveFrame, handleEyeCommand, isVisionCommand } from "../lib/vision-command";
import { startVisionAmbient, stopVisionAmbient } from "../lib/vision-ambient";
import { DesktopShell } from "../components/desktop/DesktopShell";
import { DesktopHomePanel } from "../components/desktop/DesktopHomePanel";
import { KittScanner } from "../components/KittScanner";
import { useActivity, activity } from "../lib/activity";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Alpha — Cosmic AI Companion" },
      { name: "description", content: "A voice-first AI companion. Listen, ask, navigate." },
      { property: "og:title", content: "Alpha — Cosmic AI Companion" },
      { property: "og:description", content: "A voice-first AI companion." },
    ],
  }),
  component: OrbHome,
});

function OrbHome() {
  const router = useRouter();
  const act = useActivity();
  const [interim, setInterim] = useState("");
  const [status, setStatus] = useState("Tap the orb to begin");
  const [active, setActive] = useState(false);
  const [micError, setMicError] = useState("");
  const hasUsableBrain = useAlpha(
    (s) => !!(s.settings.groqApiKey || s.settings.openaiCompatKey || s.settings.openRouterKey),
  );
  const bgEnabled = useAlpha((s) => s.settings.backgroundEnabled);
  const thinkingRef = useRef(false);
  const lastVoiceRef = useRef<{ text: string; ts: number }>({ text: "", ts: 0 });
  const [speaking, setSpeaking] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [eyeOn, setEyeOn] = useState(false);
  const [eyeError, setEyeError] = useState("");
  const ambient = useAlpha((s) => s.settings.visionAmbientEnabled);

  useEffect(() => speakingState.sub(setSpeaking), []);
  useEffect(
    () => () => {
      recognizer.dispose();
      stopSpeaking();
      stopEye();
    },
    [],
  );
  useEffect(() => subEyeActive(setEyeOn), []);
  useEffect(() => {
    if (eyeOn && ambient) startVisionAmbient();
    else stopVisionAmbient();
    return () => stopVisionAmbient();
  }, [eyeOn, ambient]);

  async function toggleEye() {
    setEyeError("");
    if (eyeOn) {
      stopEye();
      return;
    }
    try {
      await startEye();
    } catch (e: any) {
      setEyeError(e?.message || "Camera unavailable.");
    }
  }

  async function handleFinal(text: string) {
    if (thinkingRef.current) return;
    const trimmed = (text || "").trim();
    if (!trimmed) return;

    // Discard rapid double voice submissions
    const now = Date.now();
    if (trimmed === lastVoiceRef.current.text && now - lastVoiceRef.current.ts < 1000) {
      return;
    }
    lastVoiceRef.current = { text: trimmed, ts: now };

    const intent = parseIntent(trimmed);
    if (intent.kind === "navigate") {
      setStatus(`Opening ${intent.to.slice(1) || "home"}…`);
      router.navigate({ to: intent.to });
      return;
    }
    if (intent.kind === "stop") {
      recognizer.stop();
      setActive(false);
      setStatus("Paused");
      return;
    }

    thinkingRef.current = true;
    const wasListening = recognizer.isWanted;
    if (wasListening) recognizer.suspend();

    try {
      setStatus("Thinking…");
      let outImages: string[] | undefined;
      if (isVisionCommand(trimmed)) {
        const frame = await captureLiveFrame();
        if (frame) outImages = [frame];
      }
      await alphaStore.appendChat({
        id: uid(),
        role: "user",
        text: trimmed,
        images: outImages,
        ts: Date.now(),
      });

      if (!hasUsableBrain && outImages) {
        setStatus("No model key — opening settings");
        router.navigate({ to: "/settings" });
        return;
      }

      const reply = await sendChat(alphaStore.getCompleteHistory(), {
        task: outImages ? "auto" : "fast",
      });
      await alphaStore.appendChat({ id: uid(), role: "model", text: reply, ts: Date.now() });
      setStatus("Speaking…");
      await speakWith(reply);
      setStatus(recognizer.isWanted ? "Listening…" : "Tap the orb to begin");
    } catch (e: any) {
      if (e?.name === "AbortError" || /aborted/i.test(e?.message || "")) {
        setStatus("Tap the orb to begin");
        return;
      }
      const msg = e?.message || "Error";
      await alphaStore.appendChat({
        id: uid(),
        role: "system",
        text: msg,
        ts: Date.now(),
        error: true,
      });
      setStatus(msg.slice(0, 80));
    } finally {
      thinkingRef.current = false;
      // Give a small grace window then resume listening
      if (wasListening)
        setTimeout(() => {
          if (recognizer.isWanted) recognizer.resume();
        }, 500);
    }
  }

  async function toggleMic() {
    prepareUtterance();
    if (active) {
      recognizer.stop();
      setActive(false);
      setStatus("Paused");
      stopSpeaking();
      return;
    }
    setMicError("");
    recognizer.setHandlers({
      onInterim: (t) => setInterim(t),
      onFinal: (t) => {
        setInterim("");
        handleFinal(t);
      },
      onStart: () => {
        setActive(true);
        setStatus("Listening…");
      },
      onStop: () => setActive(false),
      onError: (e) => {
        setMicError(e);
        setStatus(e);
      },
    });
    recognizer.start();
  }

  const effectiveStatus = speaking
    ? "Speaking…"
    : act.kind !== "idle" && act.kind !== "listening"
      ? activity.label(act) || status
      : status;
  const mobileStatus =
    micError ||
    eyeError ||
    (effectiveStatus === "Tap the orb to begin" ? "Tap to speak" : effectiveStatus);

  return (
    <>
      {/* Desktop layout — blueprint HUD */}
      <DesktopShell
        active={active}
        onMicToggle={toggleMic}
        right={<DesktopHomePanel status={effectiveStatus} interim={interim} />}
      />
      {/* Mobile layout */}
      <div
        className="lg:hidden starfield orb-mobile-starfield isolate relative flex h-[100dvh] min-h-0 w-full max-w-full flex-col items-center overflow-hidden px-3"
        style={{
          paddingTop: "max(env(safe-area-inset-top), 0.5rem)",
          paddingBottom: "max(env(safe-area-inset-bottom), 0.5rem)",
        }}
      >
        <div className="mobile-orb-top-space shrink-0" aria-hidden="true" />

        <div className="relative flex w-full min-h-0 shrink-0 items-center justify-center">
          <div className="relative shrink-0">
            <div onClick={toggleMic} className="cursor-pointer select-none">
              <AlphaOrb
                analyser={recognizer.analyserNode}
                active={active || speaking}
                sizeCss="var(--orb-mobile-size)"
                softRipples
              />
            </div>
            {/* Matching segmented arcs bracket the Orb with equal clearance. */}
            <div
              className="pointer-events-none absolute left-1/2 z-10 w-[22rem] max-w-[92vw] -translate-x-1/2"
              style={{ top: -34 }}
            >
              <KittScanner
                curved
                mirrorY
                state={!bgEnabled ? "off" : "idle"}
                bars={34}
                height={58}
              />
            </div>
            <div
              className="pointer-events-none absolute left-1/2 z-10 w-[22rem] max-w-[92vw] -translate-x-1/2"
              style={{ top: "calc(100% - 24px)" }}
            >
              <KittScanner curved state={!bgEnabled ? "off" : "idle"} bars={34} height={58} />
            </div>
          </div>
        </div>
        <div className="mobile-orb-lower-space shrink-0" aria-hidden="true" />

        <div className="w-full max-w-md shrink-0">
          <LiveTranscript
            compact
            interim={interim}
            status={mobileStatus}
            emptyMessage="How can I help you today?"
          />
        </div>

        <div className="mobile-orb-actions mt-4 grid w-full max-w-md shrink-0 grid-cols-3 gap-2">
          <Link
            to="/chat"
            aria-label="Ask a question"
            className="mobile-orb-action-pill flex min-h-12 items-center justify-center gap-1.5 rounded-full px-1.5 py-2 text-center active:scale-95 transition"
          >
            <CircleHelp className="h-4 w-4 shrink-0 text-primary" />
            <span>Ask a question</span>
          </Link>
          <Link
            to="/reminders"
            aria-label="Set a reminder"
            className="mobile-orb-action-pill flex min-h-12 items-center justify-center gap-1.5 rounded-full px-1.5 py-2 text-center active:scale-95 transition"
          >
            <Clock className="h-4 w-4 shrink-0 text-primary" />
            <span>Set a reminder</span>
          </Link>
          <Link
            to="/notes"
            aria-label="Take a note"
            className="mobile-orb-action-pill flex min-h-12 items-center justify-center gap-1.5 rounded-full px-1.5 py-2 text-center active:scale-95 transition"
          >
            <NotebookPen className="h-4 w-4 shrink-0 text-primary" />
            <span>Take a note</span>
          </Link>
        </div>

        {/* Voice-first two-sided bottom dock arrangement */}
        <div className="mobile-orb-nav relative z-20 mt-auto flex w-full shrink-0 items-center justify-center pt-2">
          <div className="mobile-orb-nav-line" aria-hidden="true" />
          <div className="relative z-10 flex w-full max-w-sm items-center justify-between">
            <div className="relative flex flex-col items-center gap-1">
              <button
                onClick={() => {
                  setToolsOpen((v) => !v);
                  setSettingsOpen(false);
                }}
                aria-label="Alpha tools"
                aria-expanded={toolsOpen}
                className="mobile-orb-nav-button"
              >
                <Briefcase className="h-6 w-6 text-primary" />
              </button>
              <span className="mobile-orb-nav-label">Tools</span>
              {toolsOpen && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setToolsOpen(false)} />
                  <div className="absolute bottom-full left-1/2 -translate-x-1/2 sm:left-0 sm:translate-x-0 mb-3 z-20 glass neon-border rounded-2xl p-2.5 grid grid-cols-3 gap-2 w-72 backdrop-blur-xl shadow-2xl animate-in fade-in zoom-in-95 duration-100">
                    {[
                      { to: "/chat", icon: MessageSquare, label: "Chat" },
                      { to: "/notes", icon: NotebookPen, label: "Notes" },
                      { to: "/bills", icon: Wallet, label: "Bills" },
                      { to: "/image", icon: ImageIcon, label: "Image" },
                      { to: "/reminders", icon: Bell, label: "Reminders" },
                      { to: "/plans", icon: Map, label: "Plans" },
                      { to: "/memories", icon: Brain, label: "Memories" },
                    ].map(({ to, icon: Icon, label }) => (
                      <Link
                        key={to}
                        to={to as any}
                        onClick={() => setToolsOpen(false)}
                        className="flex flex-col items-center gap-1.5 px-2 py-2.5 rounded-xl bg-background/40 hover:bg-background/60 active:scale-95 transition"
                      >
                        <Icon className="w-5 h-5 text-primary" />
                        <span className="text-[10px] text-foreground/85">{label}</span>
                      </Link>
                    ))}
                  </div>
                </>
              )}
            </div>

            {/* Center: Chat button */}
            <div className="flex flex-col items-center gap-1">
              <Link
                to="/chat"
                aria-label="Open chat"
                className="mobile-orb-nav-button mobile-orb-nav-button-active"
              >
                <MessageSquare className="w-6 h-6 text-primary" />
              </Link>
              <span className="mobile-orb-nav-label mobile-orb-nav-label-active">Chat</span>
            </div>

            {/* Right dock: Settings & Eye */}
            <div className="relative flex flex-col items-center gap-1">
              <button
                onClick={() => {
                  setSettingsOpen((v) => !v);
                  setToolsOpen(false);
                }}
                aria-label="Alpha settings & controls"
                aria-expanded={settingsOpen}
                className="mobile-orb-nav-button"
              >
                <SettingsIcon className="h-6 w-6 text-primary" />
              </button>
              <span className="mobile-orb-nav-label">Settings</span>
              {settingsOpen && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setSettingsOpen(false)} />
                  <div className="absolute bottom-full right-0 mb-3 z-20 glass neon-border rounded-2xl p-2.5 grid grid-cols-2 gap-2 w-48 backdrop-blur-xl shadow-2xl animate-in fade-in zoom-in-95 duration-100">
                    <Link
                      to="/settings"
                      onClick={() => setSettingsOpen(false)}
                      className="flex flex-col items-center gap-1.5 px-2 py-2.5 rounded-xl bg-background/40 hover:bg-background/60 active:scale-95 transition"
                    >
                      <SettingsIcon className="w-5 h-5 text-primary" />
                      <span className="text-[10px] text-foreground/85">Settings</span>
                    </Link>

                    {/* Manual Live Eye activation control inside the right dock */}
                    <button
                      onClick={() => toggleEye()}
                      aria-label={eyeOn ? "Stop Live Eye" : "Enable Live Eye"}
                      className={`flex flex-col items-center gap-1.5 px-2 py-2.5 rounded-xl transition active:scale-95 ${
                        eyeOn
                          ? "bg-destructive/25 border border-destructive/60 text-destructive-foreground font-medium"
                          : "bg-background/40 hover:bg-background/60 text-foreground/85"
                      }`}
                    >
                      {eyeOn ? (
                        <EyeOff className="w-5 h-5 text-destructive" />
                      ) : (
                        <Eye className="w-5 h-5 text-primary" />
                      )}
                      <span className="text-[10px]">{eyeOn ? "Stop Eye" : "Live Eye"}</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

export default OrbHome;
