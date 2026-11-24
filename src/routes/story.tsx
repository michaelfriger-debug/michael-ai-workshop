import { createFileRoute } from "@tanstack/react-router";
import { CreateTabs } from "@/components/app/CreateTabs";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertCircle, Check, Clapperboard, Download, ImagePlus,
  Loader2, Music, Pause, Play, Plus, RefreshCw, Trash2, Wand2,
} from "lucide-react";
import { PageHeader } from "@/components/app/PageHeader";
import {
  SequenceBuilder,
  type SeqClip,
} from "@/components/app/SequenceBuilder";
import {
  createVideo,
  getVideo,
  getVideoLastFrame,
  getVideoMerge,
  getVideoModels,
  planStoryNarration,
  startStoryRender,
  STORY_VOICES,
  uploadStoryMusic,
  videoMergeFileUrl,
  videoPricePerSecond,
  generateImage,
  videoJobUrl,
  type VideoModel,
} from "@/lib/api";
import {
  STYLE_PRESETS,
  autoSceneCount,
  composeScenePrompt,
  createStoryboard,
} from "@/lib/storyboard";
import { NarrationEditor } from "@/components/app/NarrationEditor";
import { normalizeNarration, speechFit } from "@/lib/speech";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/story")({
  head: () => ({
    meta: [
      { title: "סיפור לסרט · Michael AI" },
      { property: "og:title", content: "סיפור לסרט · Michael AI" },
      { property: "og:description", content: "סוכן שהופך סיפור לסרט: אוטומטי או עם אישור אחרי כל סצנה" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      {
        name: "description",
        content: "סוכן שהופך סיפור לסרט: אוטומטי או עם אישור אחרי כל סצנה",
      },
    ],
  }),
  component: StoryPage,
});

const STORE_KEY = "michael-ai-stories";

type SceneStatus =
  | "idle"
  | "generating"
  | "review"
  | "approved"
  | "failed";

type Scene = {
  id: string;
  prompt: string;
  status: SceneStatus;
  camera?: string | undefined;
  duration?: number | undefined;
  firstFrame?: string | undefined;
  imageError?: string | undefined;
  estimate?: number | undefined;
  jobId?: string | undefined;
  url?: string | undefined;
  expiresAt?: number | undefined;
  cost?: number | undefined;
  error?: string | undefined;
  startedAt?: number | undefined;
  narration?: string | undefined;
  speechRate?: number;
};

type Story = {
  imageSpent: number;
  imageCostUnknown: boolean;
  sequenceIds: string[];
  title: string;
  globalStyle: string;
  styleId: string;
  autoCount: boolean;
  imageModel: string;
  text: string;
  count: number;
  modelId: string;
  duration: number | null;
  aspect: string | null;
  resolution: string | null;
  audio: boolean;
  continuity: boolean;
  mode: "auto" | "step";
  cap: string;
  scenes: Scene[];
  phase: "idle" | "running" | "paused";
  extraSpent: number;
  startImage: string;
  endImage: string;
  charImage: string;
  narrate: boolean;
  subs: boolean;
  voice: string;
  musicId: string;
  musicName: string;
  musicVol: number;
  clipVol: number;
};

const EMPTY: Story = {
  imageSpent: 0,
  imageCostUnknown: false,
  sequenceIds: [],
  title: "",
  globalStyle: STYLE_PRESETS[0].anchor,
  styleId: "real",
  autoCount: true,
  imageModel: "",
  text: "",
  count: 4,
  modelId: "",
  duration: null,
  aspect: null,
  resolution: null,
  audio: false,
  continuity: true,
  mode: "step",
  cap: "",
  scenes: [],
  phase: "idle",
  extraSpent: 0,
  startImage: "",
  endImage: "",
  charImage: "",
  narrate: true,
  subs: true,
  voice: "he-IL-AvriNeural",
  musicId: "",
  musicName: "",
  musicVol: 15,
  clipVol: 25,
};

function load(): Story {
  try {
    const saved = JSON.parse(
      localStorage.getItem(STORE_KEY) ||
      localStorage.getItem("michael-ai-story-v1") ||
      "null",
    ) as Story | null;

    if (!saved || !Array.isArray(saved.scenes)) {
      return EMPTY;
    }

    return {
      ...EMPTY,
      ...saved,
      phase:
        saved.phase === "running"
          ? "paused"
          : saved.phase,
      scenes: saved.scenes.map((scene) =>
        scene.status === "generating" && !scene.jobId
          ? {
              ...scene,
              status: "failed" as const,
              error:
                "הבקשה נקטעה לפני שמירת מזהה. בדוק אצל הספק לפני ניסיון נוסף כדי למנוע חיוב כפול.",
            }
          : scene,
      ),
    };
  } catch {
    return EMPTY;
  }
}

const uid = () =>
  crypto.randomUUID
    ? crypto.randomUUID()
    : String(Date.now() + Math.random());

function shrinkImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();

    image.onload = () => {
      const scale = Math.min(
        1,
        1280 / Math.max(image.width, image.height),
      );

      const canvas = document.createElement("canvas");
      canvas.width = Math.round(image.width * scale);
      canvas.height = Math.round(image.height * scale);

      canvas
        .getContext("2d")!
        .drawImage(image, 0, 0, canvas.width, canvas.height);

      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL("image/jpeg", 0.88));
    };

    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("קריאת התמונה נכשלה"));
    };

    image.src = url;
  });
}

const usd = (value: number) =>
  `$${value < 0.1 ? value.toFixed(3) : value.toFixed(2)}`;

const STATUS_TXT: Record<SceneStatus, string> = {
  idle: "בתור",
  generating: "מייצר…",
  review: "ממתין לאישור שלך",
  approved: "אושר",
  failed: "נכשל",
};

function Chips<T extends string | number>({
  label,
  options,
  value,
  onChange,
  disabled,
}: {
  label: string;
  options: T[];
  value: T | null;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  if (!options.length) return null;

  return (
    <div>
      <div className="mb-1.5 mt-3 text-sm text-muted-foreground">
        {label}
      </div>

      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <button
            key={String(option)}
            type="button"
            disabled={disabled}
            onClick={() => onChange(option)}
            aria-pressed={value === option}
            className={cn(
              "min-h-11 rounded-lg border border-border px-3 text-sm hover:bg-accent disabled:opacity-50",
              value === option &&
                "border-primary bg-accent font-medium",
            )}
          >
            {String(option)}
          </button>
        ))}
      </div>
    </div>
  );
}

function StoryPage() {
  const [st, setSt] = useState<Story>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [models, setModels] = useState<VideoModel[]>([]);
  const [planning, setPlanning] = useState(false);
  const [seqOrder, setSeqOrder] = useState<string[]>([]);

  const stRef = useRef<Story>(EMPTY);
  const framesRef = useRef<Record<string, string>>({});
  const startingRef = useRef(false);
  const mounted = useRef(true);

  const [storageError, setStorageError] = useState(false);
  const [makingImages, setMakingImages] = useState(false);

  const imageLock = useRef(false);
  const dragScene = useRef<string | null>(null);
  const planningLock = useRef(false);

  type Render = {
    status: "idle" | "working" | "done" | "failed";
    step?: string;
    id?: string;
    error?: string;
  };

  const [render, setRender] = useState<Render>({
    status: "idle",
  });

  const renderLock = useRef(false);
  const [uploading, setUploading] = useState(false);
  const [suggesting, setSuggesting] = useState(false);

  const STEP_TXT: Record<string, string> = {
    starting: "מתחיל…",
    downloading: "מוריד את הסצנות…",
    joining: "מחבר את הסצנות…",
    narrating: "מפיק קריינות…",
    mixing: "מערבב קריינות, מוזיקה וסאונד…",
  };

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    const saved = load();
    stRef.current = saved;
    setSt(saved);
    setSeqOrder(saved.sequenceIds);
    setLoaded(true);
  }, []);

  useEffect(() => {
    stRef.current = st;
    if (!loaded) return;

    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(st));
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }, [st, loaded]);

  const patch = (value: Partial<Story>) => {
    if (!mounted.current) return;

    const next = { ...stRef.current, ...value };
    stRef.current = next;
    setSt(next);
  };

  const patchScene = (
    id: string,
    value: Partial<Scene>,
  ) => {
    patch({
      scenes: stRef.current.scenes.map((scene) =>
        scene.id === id
          ? { ...scene, ...value }
          : scene,
      ),
    });
  };

  useEffect(() => {
    if (loaded) {
      patch({ sequenceIds: seqOrder });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seqOrder, loaded]);

  const pickModel = (
    selected: VideoModel,
    keep?: Story,
  ) => {
    const base = keep ?? stRef.current;

    patch({
      modelId: selected.id,
      duration: selected.supported_durations?.includes(5)
        ? 5
        : selected.supported_durations?.[0] ?? null,
      aspect: selected.supported_aspect_ratios?.includes("16:9")
        ? "16:9"
        : selected.supported_aspect_ratios?.includes("9:16")
          ? "9:16"
          : null,
      resolution: selected.supported_resolutions?.[0] ?? null,
      audio: false,
      continuity:
        base.continuity &&
        !!selected.supported_frame_images?.includes(
          "first_frame",
        ),
    });
  };

  useEffect(() => {
    getVideoModels()
      .then((list) => {
        const sorted = [...list].sort(
          (a, b) =>
            (videoPricePerSecond(a) ?? 99) -
            (videoPricePerSecond(b) ?? 99),
        );

        setModels(sorted);

        const current = stRef.current;

        if (!current.modelId && sorted[0]) {
          pickModel(sorted[0], current);
        }
      })
      .catch((error) =>
        toast.error(
          error instanceof Error
            ? error.message
            : "טעינת מודלי הווידאו נכשלה",
        ),
      );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const model = useMemo(
    () => models.find((item) => item.id === st.modelId),
    [models, st.modelId],
  );

  const canFrame =
    !!model?.supported_frame_images?.includes("first_frame");

  const canLast =
    !!model?.supported_frame_images?.includes("last_frame");

  const pps = model
    ? videoPricePerSecond(
        model,
        st.resolution ?? undefined,
        st.audio,
      )
    : null;

  const perScene =
    pps != null && st.duration
      ? pps * st.duration
      : null;

  const spent =
    st.extraSpent +
    st.imageSpent +
    st.scenes.reduce(
      (sum, scene) => sum + (scene.cost ?? 0),
      0,
    );

  const left = st.scenes.filter(
    (scene) =>
      scene.status === "idle" ||
      scene.status === "generating",
  ).length;

  const capNum =
    Number(st.cap) > 0 ? Number(st.cap) : null;

  const started = st.scenes.some(
    (scene) => scene.status !== "idle",
  );

  const allDone =
    st.scenes.length > 0 &&
    st.scenes.every(
      (scene) => scene.status === "approved",
    );

  const running = st.phase === "running";

  const plan = async () => {
    if (
      planningLock.current ||
      makingImages ||
      st.phase === "running" ||
      st.scenes.some(
        (scene) => scene.status === "generating",
      )
    ) {
      return;
    }

    const text = st.text.trim();

    if (!text) {
      toast.error("כתוב סיפור קודם");
      return;
    }

    if (
      started &&
      !window.confirm(
        "לפרק מחדש? הסצנות הקיימות יוחלפו. הורד סרטונים שתרצה לשמור לפני המשך.",
      )
    ) {
      return;
    }

    planningLock.current = true;
    setPlanning(true);

    try {
      const count = st.autoCount
        ? autoSceneCount(text)
        : Math.max(3, Math.min(8, st.count));

      const board = await createStoryboard(
        text,
        st.globalStyle,
        count,
        st.duration ?? 5,
      );

      if (!mounted.current) return;

      framesRef.current = {};

      patch({
        title: board.title,
        globalStyle: board.global_style,
        scenes: board.scenes.map((scene) => ({
          id: uid(),
          prompt: scene.visual_prompt,
          narration: scene.narration,
          camera: scene.camera_motion,
          duration: scene.duration,
          status: "idle" as const,
        })),
        phase: "idle",
        extraSpent: 0,
        imageSpent: 0,
        imageCostUnknown: false,
      });

      setSeqOrder([]);

      toast.success(
        "הסטוריבורד מוכן לעריכה וליצירת תמונות פתיחה",
      );
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "הפירוק נכשל",
      );
    } finally {
      planningLock.current = false;
      if (mounted.current) setPlanning(false);
    }
  };

  useEffect(() => {
    if (!loaded) return;

    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;

    const cycle = async () => {
      if (stopped) return;

      for (
        const scene of stRef.current.scenes.filter(
          (item) =>
            item.status === "generating" &&
            item.jobId,
        )
      ) {
        try {
          const job = await getVideo(scene.jobId!);
          if (stopped) return;

          if (job.status === "completed") {
            const url = videoJobUrl(job);

            patchScene(
              scene.id,
              url
                ? {
                    status:
                      stRef.current.mode === "auto"
                        ? "approved"
                        : "review",
                    url,
                    expiresAt: job.expires_at,
                    cost: job.usage?.cost ?? undefined,
                  }
                : {
                    status: "failed",
                    error: "הבקשה הושלמה ללא קישור לסרטון",
                  },
            );
          } else if (
            ["failed", "cancelled", "expired"].includes(
              job.status,
            )
          ) {
            patchScene(scene.id, {
              status: "failed",
              error: job.error || "יצירת הסצנה נכשלה",
            });
          }
        } catch {
          // Retry GET only. Never resubmit automatically.
        }
      }

      if (
        stRef.current.phase === "running" &&
        !startingRef.current
      ) {
        const current = stRef.current;

        const selected = models.find(
          (item) => item.id === current.modelId,
        );

        if (selected) {
          const limit =
            current.mode === "step" ||
            (current.continuity && !current.charImage)
              ? 1
              : 2;

          let slots =
            limit -
            current.scenes.filter(
              (scene) => scene.status === "generating",
            ).length;

          if (
            current.scenes.some(
              (scene) => scene.status === "review",
            )
          ) {
            slots = 0;
          }

          for (
            const scene of current.scenes.filter(
              (item) => item.status === "idle",
            )
          ) {
            if (
              stopped ||
              slots <= 0 ||
              stRef.current.phase !== "running"
            ) {
              break;
            }

            const state = stRef.current;
            const index = state.scenes.findIndex(
              (item) => item.id === scene.id,
            );

            const previous = state.scenes[index - 1];

            if (
              state.continuity &&
              !state.charImage &&
              previous &&
              previous.status !== "approved"
            ) {
              if (previous.status === "failed") {
                patch({ phase: "paused" });
              }
              break;
            }

            const price = videoPricePerSecond(
              selected,
              state.resolution ?? undefined,
              state.audio,
            );

            const estimate =
              price == null || !state.duration
                ? null
                : price * state.duration;

            const cap =
              Number(state.cap) > 0
                ? Number(state.cap)
                : null;

            const reserved =
              state.extraSpent +
              state.scenes.reduce(
                (sum, item) =>
                  sum + (
                    item.cost ??
                    item.estimate ??
                    0
                  ),
                0,
              );

            if (
              cap != null &&
              (
                estimate == null ||
                reserved + estimate > cap
              )
            ) {
              patch({ phase: "paused" });
              toast.error(
                "נעצר: המחיר לא ידוע או שהבקשה חורגת מהתקציב המשוער",
              );
              break;
            }

            startingRef.current = true;

            patchScene(scene.id, {
              status: "generating",
              jobId: undefined,
              error: undefined,
              startedAt: Date.now(),
              estimate: estimate ?? undefined,
            });

            slots--;

            try {
              let frame =
                scene.firstFrame ||
                (index === 0 ? state.startImage : "");

              if (
                state.continuity &&
                !state.charImage &&
                previous?.jobId
              ) {
                frame =
                  framesRef.current[previous.id] ||
                  await getVideoLastFrame(previous.jobId);

                framesRef.current[previous.id] = frame;
              }

              if (stopped) return;

              if (stRef.current.phase !== "running") {
                patchScene(scene.id, {
                  status: "idle",
                  estimate: undefined,
                });
                break;
              }

              const last =
                index === state.scenes.length - 1;

              const firstSupported =
                !!selected.supported_frame_images?.includes(
                  "first_frame",
                );

              const lastSupported =
                !!selected.supported_frame_images?.includes(
                  "last_frame",
                );

              const frames = [
                ...(frame && firstSupported
                  ? [{
                      type: "image_url" as const,
                      image_url: { url: frame },
                      frame_type: "first_frame" as const,
                    }]
                  : []),
                ...(
                  last &&
                  state.endImage &&
                  lastSupported
                    ? [{
                        type: "image_url" as const,
                        image_url: { url: state.endImage },
                        frame_type: "last_frame" as const,
                      }]
                    : []
                ),
              ];

              const job = await createVideo({
                model: selected.id,
                prompt: composeScenePrompt(
                  state.globalStyle,
                  scene.prompt,
                  scene.camera || "Static",
                ),
                ...(state.duration
                  ? { duration: state.duration }
                  : {}),
                ...(state.aspect
                  ? { aspect_ratio: state.aspect }
                  : {}),
                ...(state.resolution
                  ? { resolution: state.resolution }
                  : {}),
                ...(selected.generate_audio
                  ? { generate_audio: state.audio }
                  : {}),
                ...(frames.length
                  ? { frame_images: frames }
                  : {}),
                ...(state.charImage && !frames.length
                  ? {
                      input_references: [{
                        type: "image_url" as const,
                        image_url: { url: state.charImage },
                      }],
                    }
                  : {}),
              });

              if (stopped) return;

              const url = videoJobUrl(job);

              patchScene(scene.id, {
                jobId: job.id,
                status:
                  job.status === "completed" && url
                    ? (
                        state.mode === "auto"
                          ? "approved"
                          : "review"
                      )
                    : (
                        ["failed", "expired", "cancelled"]
                          .includes(job.status) ||
                        job.status === "completed"
                      )
                      ? "failed"
                      : "generating",
                url,
                expiresAt: job.expires_at,
                cost: job.usage?.cost ?? undefined,
                error: job.error,
              });
            } catch (error) {
              if (!stopped) {
                patchScene(scene.id, {
                  status: "failed",
                  error:
                    (
                      error instanceof Error
                        ? error.message
                        : "יצירה נכשלה"
                    ) +
                    " — לפני ניסיון נוסף בדוק אם הבקשה נקלטה אצל הספק.",
                });
              }
            } finally {
              startingRef.current = false;
            }
          }

          if (
            !stRef.current.scenes.some(
              (scene) =>
                scene.status === "idle" ||
                scene.status === "generating",
            )
          ) {
            patch({ phase: "idle" });
          }
        }
      }

      if (!stopped) {
        timer = setTimeout(() => {
          void cycle();
        }, 6000);
      }
    };

    void cycle();

    return () => {
      stopped = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, models]);

  const makeImages = async () => {
    if (
      imageLock.current ||
      planningLock.current ||
      stRef.current.phase === "running"
    ) {
      return;
    }

    if (!st.imageModel.trim()) {
      toast.error("הזן מזהה מודל תמונות נתמך של הספק");
      return;
    }

    const pending = st.scenes.filter(
      (scene) =>
        !scene.firstFrame &&
        scene.status === "idle",
    );

    if (
      !pending.length ||
      !window.confirm(
        "ליצור " +
        pending.length +
        " תמונות? זהו חיוב נפרד מתקרת הווידאו, והמחיר אינו זמין כאן.",
      )
    ) {
      return;
    }

    imageLock.current = true;
    setMakingImages(true);

    const snapshot = stRef.current;

    try {
      for (const scene of pending) {
        if (!mounted.current) break;

        try {
          const result = await generateImage({
            model: snapshot.imageModel.trim(),
            prompt: composeScenePrompt(
              snapshot.globalStyle,
              scene.prompt,
              "Static",
            ),
            ...(snapshot.aspect
              ? { aspect_ratio: snapshot.aspect }
              : {}),
          });

          if (!mounted.current) break;

          patch({
            imageSpent:
              stRef.current.imageSpent +
              (result.cost ?? 0),
            imageCostUnknown:
              stRef.current.imageCostUnknown ||
              result.cost == null,
          });

          if (!result.images[0]) {
            throw new Error("לא התקבלה תמונה");
          }

          const response = await fetch(result.images[0]);

          if (!response.ok) {
            throw new Error(
              "לא ניתן לשמור את התמונה. ייתכן שהספק דורש הרשאת CORS",
            );
          }

          const blob = await response.blob();

          if (!blob.type.startsWith("image/")) {
            throw new Error(
              "הספק לא החזיר קובץ תמונה",
            );
          }

          const firstFrame = await shrinkImage(
            new File([blob], "scene-image", {
              type: blob.type,
            }),
          );

          patchScene(scene.id, {
            firstFrame,
            imageError: undefined,
          });
        } catch (error) {
          patchScene(scene.id, {
            imageError:
              error instanceof Error
                ? error.message
                : "יצירת התמונה נכשלה",
          });
        }
      }
    } finally {
      imageLock.current = false;
      if (mounted.current) setMakingImages(false);
    }
  };

  const reorderScene = (id: string, target: number) => {
    if (
      stRef.current.phase === "running" ||
      stRef.current.scenes.some(
        (scene) => scene.status !== "idle",
      ) ||
      makingImages
    ) {
      return;
    }

    const next = [...stRef.current.scenes];
    const from = next.findIndex(
      (scene) => scene.id === id,
    );

    if (
      from < 0 ||
      target < 0 ||
      target >= next.length
    ) {
      return;
    }

    const item = next.splice(from, 1)[0]!;
    next.splice(target, 0, item);

    patch({ scenes: next });
  };

  const start = () => {
    if (!model || planning || makingImages) return;

    if (
      st.scenes.some((scene) => scene.firstFrame) &&
      !canFrame
    ) {
      toast.error("בחר מודל שתומך בתמונת פתיחה");
      return;
    }

    const count = st.scenes.filter(
      (scene) => scene.status === "idle",
    ).length;

    const estimate =
      perScene != null
        ? usd(
            perScene *
            (st.mode === "auto" ? count : 1),
          )
        : "לא ידועה";

    const message =
      st.mode === "auto"
        ? `להפעיל מצב אוטומטי מלא על ${count} סצנות?\nעלות משוערת: ${estimate}${capNum ? ` (תקרה ${usd(capNum)})` : ""}`
        : `להתחיל? הסוכן יעצור אחרי כל סצנה.\nעלות הסצנה הראשונה: ${estimate}`;

    if (!window.confirm(message)) return;

    patch({ phase: "running" });
  };

  const approve = (id: string) => {
    patchScene(id, { status: "approved" });
    patch({ phase: "running" });
  };

  const regenerate = (scene: Scene) => {
    if (
      !window.confirm(
        `לייצר את הסצנה מחדש?${
          perScene != null
            ? `\nעלות משוערת: ${usd(perScene)}`
            : ""
        }`,
      )
    ) {
      return;
    }

    setSt((previous) => ({
      ...previous,
      phase: "running",
      extraSpent:
        previous.extraSpent +
        (scene.cost ?? scene.estimate ?? 0),
      scenes: previous.scenes.map((item) =>
        item.id === scene.id
          ? {
              ...item,
              status: "idle" as const,
              jobId: undefined,
              url: undefined,
              cost: undefined,
              estimate: undefined,
              error: undefined,
            }
          : item,
      ),
    }));

    delete framesRef.current[scene.id];
  };

  const retry = (id: string) => {
    if (
      !window.confirm(
        "לנסות שוב? ייתכן חיוב נוסף. בדוק קודם שהבקשה הקודמת לא נקלטה אצל הספק.",
      )
    ) {
      return;
    }

    const previous = stRef.current.scenes.find(
      (scene) => scene.id === id,
    );

    patch({
      extraSpent:
        stRef.current.extraSpent +
        (previous?.cost ?? previous?.estimate ?? 0),
    });

    patchScene(id, {
      status: "idle",
      error: undefined,
      jobId: undefined,
      cost: undefined,
      estimate: undefined,
    });

    patch({ phase: "running" });
  };

  const setMode = (mode: "auto" | "step") => {
    patch({ mode });

    if (mode === "auto") {
      const review = stRef.current.scenes.find(
        (scene) => scene.status === "review",
      );

      if (review) approve(review.id);
    }
  };

  const removeScene = (id: string) => {
    patch({
      scenes: stRef.current.scenes.filter(
        (scene) => scene.id !== id,
      ),
    });
  };

  const addScene = () => {
    patch({
      scenes: [
        ...stRef.current.scenes,
        {
          id: uid(),
          prompt: "",
          status: "idle" as const,
        },
      ],
    });
  };

  const reset = () => {
    if (
      !window.confirm(
        "להתחיל מחדש? הסצנות וההתקדמות ימחקו (הסרטונים שנוצרו כבר חויבו).",
      )
    ) {
      return;
    }

    framesRef.current = {};
    setSeqOrder([]);

    const fresh = {
      ...EMPTY,
      modelId: st.modelId,
      duration: st.duration,
      aspect: st.aspect,
      resolution: st.resolution,
      mode: st.mode,
      cap: st.cap,
    };

    stRef.current = fresh;
    setSt(fresh);
  };

  const approvedIds = st.scenes
    .filter(
      (scene) =>
        scene.status === "approved" &&
        scene.jobId &&
        scene.url,
    )
    .map((scene) => scene.id);

  useEffect(() => {
    if (!loaded) return;

    setSeqOrder((previous) => {
      const allowed = new Set(approvedIds);
      const kept = previous.filter(
        (id) => allowed.has(id),
      );

      return [
        ...kept,
        ...approvedIds.filter(
          (id) => !kept.includes(id),
        ),
      ];
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [approvedIds.join("|"), loaded]);

  const seqClips: SeqClip[] = seqOrder.flatMap((id) => {
    const scene = st.scenes.find(
      (item) => item.id === id,
    );

    return scene && scene.jobId && scene.url
      ? [{
          id: scene.jobId,
          title: scene.prompt,
          url: scene.url,
          seconds: st.duration ?? scene.duration ?? null,
          narration: scene.narration,
        }]
      : [];
  });

  const moveClip = (
    index: number,
    direction: -1 | 1,
  ) => {
    setSeqOrder((previous) => {
      const target = index + direction;

      if (
        target < 0 ||
        target >= previous.length
      ) {
        return previous;
      }

      const next = [...previous];

      [next[index], next[target]] = [
        next[target]!,
        next[index]!,
      ];

      return next;
    });
  };

  const suggestNarration = async () => {
    if (!st.text.trim() || !st.scenes.length) return;

    setSuggesting(true);

    try {
      const narration = await planStoryNarration(
        st.text,
        st.scenes.map((scene) => scene.prompt),
        st.duration,
      );

      setSt((previous) => ({
        ...previous,
        scenes: previous.scenes.map((scene, index) => ({
          ...scene,
          narration: narration[index] ?? scene.narration,
        })),
      }));

      toast.success(
        "הוצעה קריינות חדשה לכל הסצנות",
      );
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "יצירת הקריינות נכשלה",
      );
    } finally {
      setSuggesting(false);
    }
  };

  const onMusic = async (file: File | undefined) => {
    if (!file) return;

    if (!file.type.startsWith("audio/")) {
      toast.error("אפשר להעלות רק קובץ שמע");
      return;
    }

    if (file.size > 25 * 1024 * 1024) {
      toast.error("הקובץ גדול מ־25MB");
      return;
    }

    setUploading(true);

    try {
      const result = await uploadStoryMusic(file);

      patch({
        musicId: result.id,
        musicName: file.name,
      });

      toast.success("המוזיקה הועלתה");
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "ההעלאה נכשלה",
      );
    } finally {
      setUploading(false);
    }
  };

  const makeMovie = async () => {
    if (renderLock.current) return;

    const clips = seqOrder.flatMap((id) => {
      const scene = st.scenes.find(
        (item) => item.id === id,
      );

      return scene && scene.jobId && scene.url
        ? [{
            id: scene.jobId,
            text:
              st.narrate || st.subs
                ? normalizeNarration(scene.narration ?? "")
                : "",
            speak: st.narrate,
          }]
        : [];
    });

    if (!clips.length) return;

    if (
      !clips.some((clip) => clip.text) &&
      !st.musicId
    ) {
      toast.error(
        "כתוב קריינות לפחות לסצנה אחת (עם קריינות או כתוביות מסומנות), או הוסף מוזיקה",
      );
      return;
    }

    const longScenes = seqOrder.filter((id) => {
      const scene = st.scenes.find(
        (item) => item.id === id,
      );

      return (
        scene &&
        st.narrate &&
        speechFit(
          scene.narration ?? "",
          st.duration ?? scene.duration ?? null,
        ).tooLong
      );
    });

    if (
      !window.confirm(
        (
          longScenes.length
            ? "יש " +
              longScenes.length +
              " סצנות עם קריינות ארוכה. מומלץ לקצר.\n"
            : ""
        ) +
        "להפיק סרט עם קריינות ומוזיקה דרך השרת? ההפקה עשויה להיות בתשלום. מהירות הדוגמה אינה משנה את מהירות הקול בסרט.",
      )
    ) {
      return;
    }

    renderLock.current = true;
    setRender({ status: "working", step: "starting" });

    try {
      const result = await startStoryRender({
        clips,
        voice: st.voice,
        subs: st.subs,
        ...(st.musicId ? { musicId: st.musicId } : {}),
        musicVolume: st.musicVol,
        clipVolume: st.clipVol,
      });

      for (;;) {
        await new Promise(
          (resolve) => setTimeout(resolve, 3000),
        );

        if (!mounted.current) return;

        const status = await getVideoMerge(result.id);

        if (status.status === "done") {
          setRender({
            status: "done",
            id: result.id,
          });
          toast.success("הסרט מוכן 🎬");
          return;
        }

        if (status.status === "failed") {
          setRender({
            status: "failed",
            error: status.error || "ההפקה נכשלה",
          });
          return;
        }

        setRender({
          status: "working",
          step: status.step || "starting",
          id: result.id,
        });
      }
    } catch (error) {
      setRender({
        status: "failed",
        error:
          error instanceof Error
            ? error.message
            : "ההפקה נכשלה",
      });
    } finally {
      renderLock.current = false;
    }
  };

  return (
    <>
      <PageHeader title="סיפור לסרט" />
      <CreateTabs />

      <div className="flex-1 overflow-y-auto" dir="rtl">
        <div className="mx-auto flex max-w-3xl flex-col gap-4 p-4 md:p-6">
          {storageError && (
            <div
              role="alert"
              className="rounded-lg border border-destructive p-3 text-sm"
            >
              השמירה המקומית נכשלה, כנראה בגלל נפח התמונות.
              אל תרענן לפני ייצוא גיבוי.{" "}
              <button
                type="button"
                onClick={() => {
                  const url = URL.createObjectURL(
                    new Blob([JSON.stringify(st)], {
                      type: "application/json",
                    }),
                  );

                  const link = document.createElement("a");
                  link.href = url;
                  link.download = "story-backup.json";
                  link.click();

                  setTimeout(
                    () => URL.revokeObjectURL(url),
                    1000,
                  );
                }}
                className="underline"
              >
                הורד גיבוי פרויקט
              </button>
            </div>
          )}

          <section className="rounded-xl border border-border bg-card p-4">
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <Clapperboard className="size-5" />
              הסיפור
            </h2>

            {st.title && (
              <h3 className="mt-2 font-medium">
                {st.title}
              </h3>
            )}

            <label className="mt-3 block text-sm">
              סגנון אחיד
              <select
                value={st.styleId}
                disabled={
                  started ||
                  planning ||
                  makingImages
                }
                onChange={(event) => {
                  const preset = STYLE_PRESETS.find(
                    (item) => item.id === event.target.value,
                  );

                  if (preset) {
                    patch({
                      styleId: preset.id,
                      globalStyle: preset.anchor,
                    });
                  }
                }}
                className="mt-1 min-h-11 w-full rounded-lg border bg-background px-3"
              >
                {STYLE_PRESETS.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="mt-3 flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={st.autoCount}
                disabled={started || planning}
                onChange={(event) =>
                  patch({ autoCount: event.target.checked })
                }
              />
              מספר סצנות אוטומטי (3–8)
            </label>

            <textarea
              disabled={
                planning ||
                makingImages ||
                running
              }
              value={st.text}
              onChange={(event) =>
                patch({ text: event.target.value })
              }
              rows={3}
              placeholder="חתול כתום הלך וקפץ על הפח, מבהלה יצא עכבר מהפח"
              className="mt-3 w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-base outline-none"
            />

            <div className="mt-3 flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-sm text-muted-foreground">
                מספר סצנות
                <input
                  type="number"
                  min={3}
                  max={8}
                  value={st.count}
                  disabled={
                    started ||
                    st.autoCount ||
                    planning
                  }
                  onChange={(event) =>
                    patch({
                      count: Math.max(
                        3,
                        Math.min(
                          8,
                          Number(event.target.value) || 3,
                        ),
                      ),
                    })
                  }
                  className="h-11 w-20 rounded-lg border border-input bg-background px-3 text-base outline-none disabled:opacity-50"
                />
              </label>

              <button
                type="button"
                onClick={() => {
                  void plan();
                }}
                disabled={
                  planning ||
                  makingImages ||
                  running ||
                  st.scenes.some(
                    (scene) =>
                      scene.status === "generating",
                  )
                }
                className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-60"
              >
                {planning ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Wand2 className="size-4" />
                )}

                {st.scenes.length
                  ? "פרק מחדש"
                  : "פרק לסצנות"}
              </button>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {([
                {
                  key: "startImage",
                  title: "תמונת פתיחה (לא חובה)",
                  ok: canFrame,
                  note: "המודל לא תומך בתמונת פתיחה",
                },
                {
                  key: "endImage",
                  title: "תמונת סיום (לא חובה)",
                  ok: canLast,
                  note: "המודל לא תומך בתמונת סיום",
                },
                {
                  key: "charImage",
                  title: "דמות קבועה (לא חובה)",
                  ok: true,
                  note: "",
                },
              ] as const).map((item) => {
                const value = st[item.key];

                return (
                  <div
                    key={item.key}
                    className="rounded-lg border border-border p-3"
                  >
                    <div className="text-sm font-medium">
                      {item.title}
                    </div>

                    {value ? (
                      <div className="mt-2 flex items-center gap-3">
                        <img
                          src={value}
                          alt=""
                          className="h-20 w-32 rounded-lg object-cover"
                        />

                        {!started && (
                          <button
                            type="button"
                            onClick={() =>
                              patch({ [item.key]: "" })
                            }
                            className="min-h-11 rounded-lg px-3 text-sm text-muted-foreground hover:bg-accent"
                          >
                            הסר
                          </button>
                        )}
                      </div>
                    ) : (
                      <label
                        className={cn(
                          "mt-2 flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-border text-sm hover:bg-accent",
                          started &&
                            "pointer-events-none opacity-50",
                        )}
                      >
                        <ImagePlus className="size-4" />
                        בחר תמונה

                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          disabled={started}
                          onChange={(event) => {
                            const file =
                              event.target.files?.[0];

                            event.target.value = "";

                            if (!file) return;

                            if (
                              !file.type.startsWith("image/")
                            ) {
                              toast.error(
                                "אפשר לצרף רק תמונה",
                              );
                              return;
                            }

                            shrinkImage(file)
                              .then((dataUrl) =>
                                patch({
                                  [item.key]: dataUrl,
                                }),
                              )
                              .catch((error) =>
                                toast.error(
                                  error instanceof Error
                                    ? error.message
                                    : "קריאת התמונה נכשלה",
                                ),
                              );
                          }}
                        />
                      </label>
                    )}

                    {value && !item.ok && model && (
                      <p className="mt-1 text-xs text-red-700">
                        {item.note}. בחר מודל אחר או
                        שהתמונה תתעלם.
                      </p>
                    )}
                  </div>
                );
              })}
            </div>

            <label
              className="mb-1.5 mt-4 block text-sm text-muted-foreground"
              htmlFor="story-model"
            >
              מודל וידאו
            </label>

            <select
              id="story-model"
              value={st.modelId}
              disabled={started}
              onChange={(event) => {
                const selected = models.find(
                  (item) => item.id === event.target.value,
                );

                if (selected) pickModel(selected);
              }}
              className="h-11 w-full rounded-lg border border-input bg-background px-3 text-base outline-none disabled:opacity-50"
            >
              {models.map((candidate) => {
                const price = videoPricePerSecond(candidate);

                return (
                  <option
                    key={candidate.id}
                    value={candidate.id}
                  >
                    {candidate.name}
                    {price != null
                      ? ` · מ־$${price.toFixed(2)} לשנייה`
                      : ""}
                  </option>
                );
              })}
            </select>

            <Chips
              label="אורך סצנה (שניות)"
              options={model?.supported_durations ?? []}
              value={st.duration}
              onChange={(value) =>
                patch({ duration: value })
              }
              disabled={started}
            />

            <Chips
              label="יחס מסך"
              options={
                (model?.supported_aspect_ratios ?? [])
                  .filter(
                    (value) =>
                      value === "16:9" ||
                      value === "9:16",
                  )
              }
              value={st.aspect}
              onChange={(value) =>
                patch({ aspect: value })
              }
              disabled={started}
            />

            <Chips
              label="רזולוציה"
              options={model?.supported_resolutions ?? []}
              value={st.resolution}
              onChange={(value) =>
                patch({ resolution: value })
              }
              disabled={started}
            />

            <div className="mt-3 flex flex-col gap-1">
              {model?.generate_audio && (
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={st.audio}
                    disabled={started}
                    onChange={(event) =>
                      patch({ audio: event.target.checked })
                    }
                    className="size-4"
                  />
                  עם סאונד
                </label>
              )}

              <label
                className={cn(
                  "flex min-h-11 items-center gap-2 text-sm",
                  !canFrame && "opacity-50",
                )}
              >
                <input
                  type="checkbox"
                  checked={
                    st.continuity &&
                    canFrame &&
                    !st.charImage
                  }
                  disabled={
                    !canFrame ||
                    started ||
                    !!st.charImage
                  }
                  onChange={(event) =>
                    patch({
                      continuity: event.target.checked,
                    })
                  }
                  className="size-4"
                />

                המשכיות: הפריים האחרון של סצנה הופך
                לפריים הראשון של הבאה

                {!canFrame && (
                  <span className="text-xs text-muted-foreground">
                    (המודל לא תומך)
                  </span>
                )}

                {st.charImage && (
                  <span className="text-xs text-muted-foreground">
                    (כבוי כשיש דמות קבועה)
                  </span>
                )}
              </label>

              {st.charImage && (
                <p className="text-xs text-muted-foreground">
                  הדמות נשלחת כהפניה בכל סצנה.
                  בסצנה עם תמונת פתיחה או סיום
                  ההפניה אינה נשלחת. לא כל מודל
                  תומך בהפניות; אם מתקבלת שגיאה,
                  נסה מודל אחר.
                </p>
              )}
            </div>

            <div className="mt-2 text-sm text-muted-foreground">
              עלות משוערת לסצנה:{" "}
              <bdi
                dir="ltr"
                className="font-medium text-foreground"
              >
                {perScene != null
                  ? usd(perScene)
                  : "—"}
              </bdi>

              {perScene != null &&
                st.scenes.length > 0 && (
                  <>
                    {" "}· לכל הסיפור:{" "}
                    <bdi
                      dir="ltr"
                      className="font-medium text-foreground"
                    >
                      {usd(perScene * st.scenes.length)}
                    </bdi>
                  </>
                )}
            </div>
          </section>

          <section className="grid gap-3 sm:grid-cols-2">
            {([
              {
                id: "auto",
                title: "אוטומטי מלא",
                desc:
                  "מייצר את כל הסצנות ברצף ואחר כך אפשר לחבר לסרט אחד.",
              },
              {
                id: "step",
                title: "עצירה אחרי כל סצנה",
                desc:
                  "אתה העורך: צופה, מאשר, או משנה ומייצר מחדש.",
              },
            ] as const).map((mode) => (
              <button
                key={mode.id}
                type="button"
                onClick={() => setMode(mode.id)}
                aria-pressed={st.mode === mode.id}
                className={cn(
                  "rounded-xl border bg-card p-4 text-start",
                  st.mode === mode.id
                    ? "border-2 border-primary"
                    : "border-border hover:bg-accent",
                )}
              >
                <div className="font-medium">
                  {mode.title}
                </div>
                <div className="mt-1 text-sm text-muted-foreground">
                  {mode.desc}
                </div>
              </button>
            ))}

            {st.mode === "auto" && (
              <label className="flex items-center gap-2 text-sm text-muted-foreground sm:col-span-2">
                תקרת עלות בדולרים (לא חובה)

                <input
                  type="number"
                  min={0}
                  step="0.5"
                  inputMode="decimal"
                  value={st.cap}
                  placeholder="ללא"
                  onChange={(event) =>
                    patch({ cap: event.target.value })
                  }
                  className="h-11 w-28 rounded-lg border border-input bg-background px-3 text-base outline-none"
                  dir="ltr"
                />
              </label>
            )}
          </section>

          {st.scenes.length > 0 && (
            <section className="rounded-xl border border-border bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-semibold">
                  סצנות
                </h2>

                <span className="text-sm text-muted-foreground">
                  עלות עד כה{" "}
                  <bdi
                    dir="ltr"
                    className="font-medium text-foreground"
                  >
                    {usd(spent)}
                  </bdi>

                  {perScene != null && left > 0 && (
                    <>
                      {" "}· נשאר ~
                      <bdi dir="ltr">
                        {usd(perScene * left)}
                      </bdi>
                    </>
                  )}
                </span>
              </div>

              <div className="mt-3 space-y-3">
                <label className="block text-sm">
                  מזהה מודל תמונות נתמך ב־OpenRouter
                  <input
                    dir="ltr"
                    value={st.imageModel}
                    disabled={makingImages || running}
                    onChange={(event) =>
                      patch({
                        imageModel: event.target.value,
                      })
                    }
                    placeholder="מזהה מדויק מהספק"
                    className="mt-1 min-h-11 w-full rounded-lg border bg-background px-3"
                  />
                </label>

                <button
                  type="button"
                  disabled={
                    makingImages ||
                    planning ||
                    running ||
                    !canFrame ||
                    st.scenes.some(
                      (scene) =>
                        scene.status === "generating",
                    )
                  }
                  onClick={() => {
                    void makeImages();
                  }}
                  className="min-h-11 rounded-lg border px-3 disabled:opacity-50"
                >
                  {makingImages
                    ? "מייצר תמונות…"
                    : "ייצר תמונות פתיחה חסרות"}
                </button>

                <p className="text-xs text-muted-foreground">
                  יצירת תמונות מחויבת בנפרד מתקרת הווידאו.
                  מחיר תכנון וקריינות אינו כלול באומדן.
                  המשכיות מפריים קודם מחייבת יצירה סדרתית
                  וגוברת על תמונת הסצנה. לתמונות עצמאיות
                  ועד שני סרטונים במקביל, כבה המשכיות
                  ובחר מצב אוטומטי.
                </p>

                {st.imageCostUnknown && (
                  <p className="text-xs text-muted-foreground">
                    לחלק מהתמונות לא התקבל מחיר;
                    הסכום המוצג חלקי.
                  </p>
                )}

                <progress
                  value={
                    st.scenes.filter(
                      (scene) =>
                        scene.status === "approved" ||
                        scene.status === "review",
                    ).length
                  }
                  max={st.scenes.length}
                  className="w-full"
                  aria-label="התקדמות יצירת סרטונים"
                />

                <p className="text-sm">
                  {
                    st.scenes.filter(
                      (scene) =>
                        scene.status === "approved" ||
                        scene.status === "review",
                    ).length
                  }
                  {" "}מתוך {st.scenes.length} מוכנות ·{" "}
                  {
                    st.scenes.filter(
                      (scene) => scene.status === "failed",
                    ).length
                  }
                  {" "}שגיאות
                </p>
              </div>

              <div className="mt-3 flex flex-col gap-3">
                {st.scenes.map((scene, index) => (
                  <div
                    key={scene.id}
                    draggable={
                      !started &&
                      !running &&
                      !makingImages
                    }
                    onDragStart={() => {
                      dragScene.current = scene.id;
                    }}
                    onDragOver={(event) =>
                      event.preventDefault()
                    }
                    onDrop={(event) => {
                      event.preventDefault();

                      if (dragScene.current) {
                        reorderScene(
                          dragScene.current,
                          index,
                        );
                      }

                      dragScene.current = null;
                    }}
                    className={cn(
                      "rounded-lg border p-3",
                      scene.status === "review"
                        ? "border-2 border-primary"
                        : "border-border",
                      scene.status === "idle" &&
                        "border-dashed",
                    )}
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className={cn(
                          "grid size-6 shrink-0 place-items-center rounded-full text-xs",
                          scene.status === "approved"
                            ? "bg-green-100 text-green-800"
                            : scene.status === "failed"
                              ? "bg-red-100 text-red-800"
                              : "bg-accent",
                        )}
                      >
                        {scene.status === "approved" ? (
                          <Check className="size-3.5" />
                        ) : scene.status === "generating" ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          index + 1
                        )}
                      </span>

                      <span className="flex-1 text-sm font-medium">
                        סצנה {index + 1}
                      </span>

                      <span
                        className={cn(
                          "text-xs",
                          scene.status === "review"
                            ? "text-primary"
                            : "text-muted-foreground",
                        )}
                      >
                        {STATUS_TXT[scene.status]}

                        {scene.cost != null && (
                          <>
                            {" "}·{" "}
                            <bdi dir="ltr">
                              {usd(scene.cost)}
                            </bdi>
                          </>
                        )}
                      </span>

                      {scene.status === "idle" && (
                        <button
                          type="button"
                          disabled={running || makingImages}
                          onClick={() =>
                            removeScene(scene.id)
                          }
                          aria-label="מחק סצנה"
                          className="grid size-11 place-items-center rounded-lg text-muted-foreground hover:bg-accent"
                        >
                          <Trash2 className="size-4" />
                        </button>
                      )}
                    </div>

                    {!started && (
                      <div className="mt-2 flex gap-2">
                        <button
                          type="button"
                          disabled={
                            index === 0 ||
                            makingImages
                          }
                          onClick={() =>
                            reorderScene(scene.id, index - 1)
                          }
                          className="min-h-11 rounded-lg border px-3"
                        >
                          הזז מעלה
                        </button>

                        <button
                          type="button"
                          disabled={
                            index === st.scenes.length - 1 ||
                            makingImages
                          }
                          onClick={() =>
                            reorderScene(scene.id, index + 1)
                          }
                          className="min-h-11 rounded-lg border px-3"
                        >
                          הזז מטה
                        </button>
                      </div>
                    )}

                    {scene.firstFrame && (
                      <img
                        src={scene.firstFrame}
                        alt={
                          "תמונת פתיחה לסצנה " +
                          (index + 1)
                        }
                        className="mt-2 max-h-64 w-full rounded-lg object-contain"
                      />
                    )}

                    {scene.imageError && (
                      <p
                        role="alert"
                        className="text-sm text-destructive"
                      >
                        {scene.imageError}
                      </p>
                    )}

                    <label className="mt-2 block text-sm">
                      תנועת מצלמה
                      <select
                        value={scene.camera || "Static"}
                        disabled={
                          scene.status === "generating" ||
                          scene.status === "approved" ||
                          makingImages
                        }
                        onChange={(event) =>
                          patchScene(scene.id, {
                            camera: event.target.value,
                          })
                        }
                        className="min-h-11 rounded-lg border bg-background px-3"
                      >
                        {[
                          "Pan", "Zoom", "Dolly", "Static",
                        ].map((camera) => (
                          <option key={camera}>
                            {camera}
                          </option>
                        ))}
                      </select>
                    </label>

                    <textarea
                      value={scene.prompt}
                      onChange={(event) =>
                        patchScene(scene.id, {
                          prompt: event.target.value,
                          firstFrame: undefined,
                        })
                      }
                      disabled={
                        scene.status === "generating" ||
                        scene.status === "approved" ||
                        makingImages
                      }
                      rows={2}
                      dir="ltr"
                      className="mt-2 w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none disabled:opacity-60"
                    />

                    <NarrationEditor
                      value={scene.narration ?? ""}
                      onChange={(narration) =>
                        patchScene(scene.id, { narration })
                      }
                      duration={
                        st.duration ??
                        scene.duration ??
                        null
                      }
                      rate={scene.speechRate ?? 1}
                      onRateChange={(speechRate) =>
                        patchScene(scene.id, { speechRate })
                      }
                      disabled={
                        render.status === "working"
                      }
                    />

                    {(
                      scene.status === "review" ||
                      scene.status === "approved"
                    ) && scene.url && (
                      <video
                        src={scene.url}
                        controls
                        playsInline
                        className="mt-2 max-h-72 w-full rounded-lg bg-black"
                      />
                    )}

                    {scene.status === "failed" && (
                      <div className="mt-2 flex items-start gap-2 text-sm text-red-700">
                        <AlertCircle className="mt-0.5 size-4 shrink-0" />
                        {scene.error || "הסצנה נכשלה"}
                      </div>
                    )}

                    {scene.status === "review" && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            approve(scene.id)
                          }
                          className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground"
                        >
                          <Check className="size-4" />
                          אשר והמשך
                        </button>

                        <button
                          type="button"
                          disabled={running || makingImages}
                          onClick={() =>
                            regenerate(scene)
                          }
                          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-4 text-sm hover:bg-accent"
                        >
                          <RefreshCw className="size-4" />
                          ייצר מחדש עם הפרומפט
                        </button>
                      </div>
                    )}

                    {scene.status === "failed" && (
                      <button
                        type="button"
                        disabled={running || makingImages}
                        onClick={() => retry(scene.id)}
                        className="mt-2 inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-4 text-sm hover:bg-accent"
                      >
                        <RefreshCw className="size-4" />
                        נסה שוב
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                {!started && (
                  <button
                    type="button"
                    disabled={
                      makingImages ||
                      st.scenes.length >= 8
                    }
                    onClick={addScene}
                    className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 text-sm hover:bg-accent"
                  >
                    <Plus className="size-4" />
                    הוסף סצנה
                  </button>
                )}

                {!allDone && !running && (
                  <button
                    type="button"
                    onClick={start}
                    disabled={
                      makingImages ||
                      planning ||
                      !model ||
                      st.scenes.some(
                        (scene) =>
                          !scene.prompt.trim() &&
                          scene.status === "idle",
                      )
                    }
                    className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-60"
                  >
                    <Play className="size-4" />
                    {started ? "המשך" : "התחל"}
                  </button>
                )}

                {running && (
                  <button
                    type="button"
                    onClick={() =>
                      patch({ phase: "paused" })
                    }
                    className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-4 text-sm hover:bg-accent"
                  >
                    <Pause className="size-4" />
                    עצור אחרי הסצנה הנוכחית
                  </button>
                )}

                <button
                  type="button"
                  onClick={reset}
                  disabled={
                    running ||
                    makingImages ||
                    planning ||
                    st.scenes.some(
                      (scene) =>
                        scene.status === "generating",
                    )
                  }
                  className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm text-muted-foreground hover:bg-accent"
                >
                  התחל מחדש
                </button>
              </div>

              {allDone && (
                <p className="mt-3 text-sm text-green-700">
                  כל הסצנות מוכנות. אפשר לחבר לסרט אחד למטה.
                </p>
              )}

              <p className="mt-2 text-xs text-muted-foreground">
                הקישורים לסרטונים פגי תוקף אחרי זמן קצר,
                אז כדאי לחבר ולהוריד את הסרט מיד.
              </p>
            </section>
          )}

          {seqClips.length >= 1 && (
            <SequenceBuilder
              clips={seqClips}
              onMove={moveClip}
              onRemove={(jobId) => {
                const scene = st.scenes.find(
                  (item) => item.jobId === jobId,
                );

                if (scene) {
                  setSeqOrder((previous) =>
                    previous.filter(
                      (id) => id !== scene.id,
                    ),
                  );
                }
              }}
              onClear={() => setSeqOrder([])}
            />
          )}

          {seqClips.length >= 1 && (
            <section className="rounded-xl border border-border bg-card p-4">
              <h2 className="flex items-center gap-2 text-lg font-semibold">
                <Music className="size-5" />
                קריינות ומוזיקה
              </h2>

              <p className="mt-1 text-sm text-muted-foreground">
                הקריינות נכתבת בכל סצנה למעלה ומנורמלת
                לפני הפקה. כאן בוחרים קול ומוזיקה
                ומפיקים סרט אחד. מהירות ההאזנה המקדימה
                אינה משנה את מהירות הקריינות בסרט.
              </p>

              <label className="mt-3 flex min-h-11 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={st.narrate}
                  onChange={(event) =>
                    patch({
                      narrate: event.target.checked,
                    })
                  }
                  className="size-4"
                />
                קריינות בעברית
              </label>

              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={st.subs}
                  onChange={(event) =>
                    patch({
                      subs: event.target.checked,
                    })
                  }
                  className="size-4"
                />
                כתוביות בעברית באמצעות השרת הקיים
                (תזמון ברמת מילה דורש שדרוג שרת)
              </label>

              {st.narrate && (
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={st.voice}
                    onChange={(event) =>
                      patch({ voice: event.target.value })
                    }
                    aria-label="קול"
                    className="h-11 rounded-lg border border-input bg-background px-3 text-base outline-none"
                  >
                    {STORY_VOICES.map((voice) => (
                      <option
                        key={voice.id}
                        value={voice.id}
                      >
                        {voice.label}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={() => {
                      void suggestNarration();
                    }}
                    disabled={suggesting}
                    className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 text-sm hover:bg-accent disabled:opacity-60"
                  >
                    {suggesting ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <Wand2 className="size-4" />
                    )}
                    הצע קריינות מחדש
                  </button>
                </div>
              )}

              <div className="mt-3 text-sm text-muted-foreground">
                מוזיקת רקע
              </div>

              {st.musicId ? (
                <div className="mt-1 flex items-center gap-2">
                  <span
                    className="flex-1 truncate text-sm"
                    dir="ltr"
                  >
                    {st.musicName || "קובץ מוזיקה"}
                  </span>

                  <button
                    type="button"
                    onClick={() =>
                      patch({
                        musicId: "",
                        musicName: "",
                      })
                    }
                    className="min-h-11 rounded-lg px-3 text-sm text-muted-foreground hover:bg-accent"
                  >
                    הסר
                  </button>
                </div>
              ) : (
                <label className="mt-1 flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-border text-sm hover:bg-accent">
                  {uploading ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Music className="size-4" />
                  )}

                  {uploading
                    ? "מעלה…"
                    : "העלה קובץ מוזיקה (mp3)"}

                  <input
                    type="file"
                    accept="audio/*"
                    className="hidden"
                    disabled={uploading}
                    onChange={(event) => {
                      const file =
                        event.target.files?.[0];

                      event.target.value = "";
                      void onMusic(file);
                    }}
                  />
                </label>
              )}

              {st.musicId && (
                <label className="mt-2 flex items-center gap-3 text-sm text-muted-foreground">
                  עוצמת מוזיקה

                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={st.musicVol}
                    onChange={(event) =>
                      patch({
                        musicVol: Number(event.target.value),
                      })
                    }
                    className="flex-1"
                  />

                  <bdi
                    dir="ltr"
                    className="w-10 text-foreground"
                  >
                    {st.musicVol}%
                  </bdi>
                </label>
              )}

              <label className="mt-2 flex items-center gap-3 text-sm text-muted-foreground">
                סאונד מקורי של הסרטונים

                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={st.clipVol}
                  onChange={(event) =>
                    patch({
                      clipVol: Number(event.target.value),
                    })
                  }
                  className="flex-1"
                />

                <bdi
                  dir="ltr"
                  className="w-10 text-foreground"
                >
                  {st.clipVol}%
                </bdi>
              </label>

              {st.musicId && st.narrate && (
                <p className="mt-2 text-xs text-muted-foreground">
                  המוזיקה נשלחת למנגנון הערבוב הקיים.
                  הנמכה אוטומטית בזמן דיבור תלויה בשרת;
                  לבקרה ידנית השתמש בעוצמות למעלה.
                </p>
              )}

              <button
                type="button"
                onClick={() => {
                  void makeMovie();
                }}
                disabled={render.status === "working"}
                className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-60"
              >
                {render.status === "working" ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Clapperboard className="size-4" />
                )}

                {render.status === "working"
                  ? (
                      STEP_TXT[
                        render.step ?? "starting"
                      ] ?? "מפיק…"
                    )
                  : "הפק סרט עם קריינות ומוזיקה"}
              </button>

              {render.status === "failed" && (
                <div className="mt-2 flex items-start gap-2 text-sm text-red-700">
                  <AlertCircle className="mt-0.5 size-4 shrink-0" />
                  {render.error}
                </div>
              )}

              {render.status === "done" && render.id && (
                <div className="mt-3">
                  <video
                    src={videoMergeFileUrl(render.id)}
                    controls
                    playsInline
                    className="max-h-80 w-full rounded-lg bg-black"
                  />

                  <a
                    href={videoMergeFileUrl(render.id)}
                    download
                    className="mt-2 inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-4 text-sm hover:bg-accent"
                  >
                    <Download className="size-4" />
                    הורד את הסרט
                  </a>
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </>
  );
}
