import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  getVideoMerge,
  startStoryRender,
  STORY_VOICES,
  uploadStoryMusic,
  videoMergeFileUrl,
  type VideoMergeStatus,
} from "@/lib/api";
import { NarrationEditor } from "@/components/app/NarrationEditor";
import { normalizeNarration, speechFit } from "@/lib/speech";

export type VideoVoiceoverSettings = {
  narration: string;
  voice: string;
  rate: number;
  subtitles: boolean;
  musicId: string;
  musicName: string;
  musicVolume: number;
  clipVolume: number;
  renderId: string;
};

export const DEFAULT_VOICEOVER: VideoVoiceoverSettings = {
  narration: "",
  voice: "he-IL-AvriNeural",
  rate: 1,
  subtitles: true,
  musicId: "",
  musicName: "",
  musicVolume: 15,
  clipVolume: 25,
  renderId: "",
};

type Props = {
  jobId: string;
  duration: number | null;
  value?: VideoVoiceoverSettings | undefined;
  onChange: (value: VideoVoiceoverSettings) => void;
};

export function VideoVoiceover({
  jobId,
  duration,
  value,
  onChange,
}: Props) {
  const [settings, setSettings] = useState<VideoVoiceoverSettings>(
    () => ({ ...DEFAULT_VOICEOVER, ...value }),
  );

  const [status, setStatus] = useState<VideoMergeStatus | null>(null);
  const [posting, setPosting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [pollError, setPollError] = useState("");

  const locked = useRef(false);
  const alive = useRef(true);

  const working =
    posting ||
    (
      !!settings.renderId &&
      status?.status !== "done" &&
      status?.status !== "failed"
    );

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const commit = (next: VideoVoiceoverSettings) => {
    setSettings(next);
    onChange(next);
  };

  const change = (patch: Partial<VideoVoiceoverSettings>) => {
    commit({ ...settings, ...patch, renderId: "" });
    setStatus(null);
  };

  useEffect(() => {
    if (!settings.renderId) return;

    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;

    const tick = async () => {
      try {
        const next = await getVideoMerge(settings.renderId);
        if (stopped) return;

        setStatus(next);
        setPollError("");

        if (
          next.status === "done" ||
          next.status === "failed"
        ) {
          return;
        }
      } catch {
        if (!stopped) {
          setPollError(
            "לא התקבל סטטוס מהשרת. המעקב ינסה שוב ללא יצירת בקשה נוספת.",
          );
        }
      }

      if (!stopped) {
        timer = setTimeout(() => {
          void tick();
        }, 3000);
      }
    };

    void tick();

    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [settings.renderId]);

  const render = async () => {
    if (locked.current || working || uploading) return;

    const text = normalizeNarration(settings.narration);

    if (!text) {
      toast.error("כתוב קריינות קודם");
      return;
    }

    const warning = speechFit(text, duration).tooLong
      ? "הקריינות ארוכה מהמשך המשוער. מומלץ לקצר לפני הפקה.\n"
      : "";

    if (
      !window.confirm(
        warning +
        "להפיק גרסה עם קריינות? ההפקה משתמשת בשירותי השרת ויכולה להיות בתשלום. מהירות הדוגמה אינה מועברת לשרת.",
      )
    ) {
      return;
    }

    locked.current = true;
    setPosting(true);

    try {
      const result = await startStoryRender({
        clips: [{ id: jobId, text, speak: true }],
        voice: settings.voice,
        subs: settings.subtitles,
        ...(settings.musicId
          ? { musicId: settings.musicId }
          : {}),
        musicVolume: settings.musicVolume,
        clipVolume: settings.clipVolume,
      });

      if (!alive.current) return;

      commit({ ...settings, renderId: result.id });
      setStatus({ status: "working", step: "starting" });
    } catch (error) {
      if (alive.current) {
        toast.error(
          (error instanceof Error
            ? error.message
            : "ההפקה נכשלה") +
          " אם הבקשה נקטעה, בדוק בשרת לפני ניסיון נוסף.",
        );
      }
    } finally {
      locked.current = false;
      if (alive.current) setPosting(false);
    }
  };

  return (
    <details
      className="mt-3 rounded-lg border border-border p-3"
      dir="rtl"
    >
      <summary className="cursor-pointer text-sm font-medium">
        קריינות, כתוביות ומוזיקת רקע
      </summary>

      <NarrationEditor
        value={settings.narration}
        duration={duration}
        rate={settings.rate}
        disabled={working || uploading}
        onChange={(narration) => change({ narration })}
        onRateChange={(rate) => change({ rate })}
      />

      <label className="mt-2 block text-sm">
        קול הסרט הסופי
        <select
          value={settings.voice}
          disabled={working || uploading}
          onChange={(event) =>
            change({ voice: event.target.value })
          }
          className="ms-2 min-h-11 rounded-lg border bg-background px-2"
        >
          {STORY_VOICES.map((voice) => (
            <option key={voice.id} value={voice.id}>
              {voice.label}
            </option>
          ))}
        </select>
      </label>

      <label className="mt-2 flex min-h-11 items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={settings.subtitles}
          disabled={working || uploading}
          onChange={(event) =>
            change({ subtitles: event.target.checked })
          }
        />
        כתוביות באמצעות מנגנון השרת הקיים
      </label>

      <p className="text-xs text-muted-foreground">
        תזמון הכתוביות ו־Audio Ducking תלויים בשרת הקיים.
        לא נוספו כאן זמני מילים או מנגנון Ducking חדש.
      </p>

      <label className="mt-2 block text-sm">
        מוזיקת רקע (לא חובה)
        <input
          type="file"
          accept="audio/*"
          disabled={working || uploading}
          className="mt-1 block w-full text-sm"
          onChange={async (event) => {
            const file = event.target.files?.[0];
            event.target.value = "";

            if (!file) return;

            if (
              !file.type.startsWith("audio/") ||
              file.size > 25 * 1024 * 1024
            ) {
              toast.error("בחר קובץ שמע עד 25MB");
              return;
            }

            setUploading(true);

            try {
              const result = await uploadStoryMusic(file);

              if (alive.current) {
                change({
                  musicId: result.id,
                  musicName: file.name,
                });
              }
            } catch (error) {
              if (alive.current) {
                toast.error(
                  error instanceof Error
                    ? error.message
                    : "העלאה נכשלה",
                );
              }
            } finally {
              if (alive.current) setUploading(false);
            }
          }}
        />
      </label>

      {settings.musicId && (
        <div className="mt-2 text-sm">
          <span>{settings.musicName}</span>
          <button
            type="button"
            disabled={working || uploading}
            onClick={() =>
              change({ musicId: "", musicName: "" })
            }
            className="ms-2 min-h-11 rounded-lg border px-3"
          >
            הסר מוזיקה
          </button>
        </div>
      )}

      <label className="mt-2 flex items-center gap-2 text-sm">
        מוזיקה: {settings.musicVolume}%
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={settings.musicVolume}
          disabled={working || uploading}
          onChange={(event) =>
            change({ musicVolume: Number(event.target.value) })
          }
        />
      </label>

      <label className="mt-2 flex items-center gap-2 text-sm">
        קול מקורי: {settings.clipVolume}%
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={settings.clipVolume}
          disabled={working || uploading}
          onChange={(event) =>
            change({ clipVolume: Number(event.target.value) })
          }
        />
      </label>

      <button
        type="button"
        disabled={
          working ||
          uploading ||
          !settings.narration.trim()
        }
        onClick={() => {
          void render();
        }}
        className="mt-3 min-h-11 rounded-lg border px-3 text-sm disabled:opacity-50"
      >
        {working
          ? "מפיק קריינות וסרט…"
          : "הפק גרסה עם קריינות"}
      </button>

      {pollError && (
        <p
          role="status"
          className="mt-2 text-xs text-muted-foreground"
        >
          {pollError}
        </p>
      )}

      {status?.status === "failed" && (
        <p
          role="alert"
          className="mt-2 text-sm text-destructive"
        >
          {status.error || "ההפקה נכשלה"}
        </p>
      )}

      {status?.status === "done" && settings.renderId && (
        <div className="mt-3">
          <video
            src={videoMergeFileUrl(settings.renderId)}
            controls
            playsInline
            className="w-full rounded-lg bg-black"
          />
          <a
            href={videoMergeFileUrl(settings.renderId)}
            download
            className="mt-2 inline-flex min-h-11 items-center rounded-lg border px-3 text-sm"
          >
            הורד סרטון עם קריינות
          </a>
        </div>
      )}
    </details>
  );
}
