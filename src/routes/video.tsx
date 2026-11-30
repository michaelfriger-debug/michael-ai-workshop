import { createFileRoute } from "@tanstack/react-router";
import { CreateTabs } from "@/components/app/CreateTabs";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertCircle,
  ChevronDown,
  Clapperboard,
  Download,
  ImagePlus,
  Loader2,
  Trash2,
  X,
} from "lucide-react";
import { PageHeader } from "@/components/app/PageHeader";
import {
  SequenceBuilder,
  type SeqClip,
} from "@/components/app/SequenceBuilder";
import {
  createVideo,
  getVideo,
  getVideoModels,
  getVideoLastFrame,
  videoJobUrl,
  videoPricePerSecond,
  type VideoJob,
  type VideoModel,
  type VideoStatus,
} from "@/lib/api";
import { NarrationEditor } from "@/components/app/NarrationEditor";
import {
  VideoVoiceover,
  DEFAULT_VOICEOVER,
  type VideoVoiceoverSettings,
} from "@/components/app/VideoVoiceover";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { VideoGenerationControls } from "@/components/app/VideoGenerationControls";
import { VideoAudioStudio } from "@/components/app/VideoAudioStudio";
import { VideoEditor } from "@/components/app/VideoEditor";
import { EMPTY_GENERATION, composeGenerationPrompt, hasGenerationSettings, type GenerationSettings } from "@/lib/videoGeneration";
import { generationDemo } from "@/mocks/videoGeneration";
import { isMockMode } from "@/lib/api";

export const Route = createFileRoute("/video")({
  head: () => ({
    meta: [
      { title: "סרטונים · Michael AI" },
      { property: "og:title", content: "סרטונים · Michael AI" },
      { property: "og:description", content: "סטודיו הסרטונים של Michael AI: יצירה, תמונות ייחוס ובקרות בימוי בהדגמה" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      {
        name: "description",
        content: "סטודיו הסרטונים של Michael AI: יצירה, תמונות ייחוס ובקרות בימוי בהדגמה",
      },
    ],
  }),
  component: VideoPage,
});

const STORE_KEY = "michael-ai-videos";
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

type SavedVideo = {
  voiceover?: VideoVoiceoverSettings;
  id: string;
  model: string;
  modelName: string;
  prompt: string;
  duration: number | null;
  aspect: string;
  resolution: string;
  audio: boolean;
  withImage: boolean;
  createdAt: number;
  status: VideoStatus;
  estimate: number | null;
  url?: string | undefined;
  expiresAt?: number | undefined;
  cost?: number | null | undefined;
  error?: string | undefined;
};

function loadVideos(): SavedVideo[] {
  try {
    const value = JSON.parse(
      localStorage.getItem(STORE_KEY) || "[]",
    );
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function saveVideos(videos: SavedVideo[]) {
  try {
    localStorage.setItem(
      STORE_KEY,
      JSON.stringify(videos.slice(0, 100)),
    );
  } catch {
    // Storage may be full.
  }
}

const ACTIVE: VideoStatus[] = ["pending", "in_progress"];

const STATUS_TXT: Record<VideoStatus, string> = {
  pending: "בתור",
  in_progress: "בתהליך",
  completed: "מוכן",
  failed: "נכשל",
  cancelled: "בוטל",
  expired: "פג תוקף",
};

const usd = (value: number) =>
  `$${value < 0.1 ? value.toFixed(3) : value.toFixed(2)}`;

const elapsed = (from: number, now: number) => {
  const seconds = Math.max(
    0,
    Math.floor((now - from) / 1000),
  );

  return `${Math.floor(seconds / 60)}:${String(
    seconds % 60,
  ).padStart(2, "0")}`;
};

const minPrice = (model: VideoModel) =>
  videoPricePerSecond(model);

/** Provider label parsed from "Provider: Model Name"; falls back to "אחר" when the name has no prefix. */
const familyOf = (model: VideoModel) =>
  model.name.includes(":") ? model.name.split(":")[0]!.trim() : "אחר";

const PROMPT_FIELDS = [
  {
    key: "subject",
    label: "נושא",
    placeholder: "למשל: רחפן מעל חוף תל אביב",
  },
  {
    key: "action",
    label: "פעולה",
    placeholder: "למשל: טס קדימה לאורך קו החוף",
  },
  {
    key: "environment",
    label: "סביבה",
    placeholder: "למשל: ים רגוע בשעת שקיעה",
  },
  {
    key: "style",
    label: "סגנון חזותי",
    placeholder: "למשל: צילום קולנועי מציאותי",
  },
  {
    key: "lighting",
    label: "תאורה",
    placeholder: "למשל: אור זהוב ורך",
  },
  {
    key: "camera",
    label: "תנועת מצלמה",
    placeholder: "למשל: תנועה איטית ויציבה",
  },
] as const;

type PromptField = (typeof PROMPT_FIELDS)[number]["key"];
type PromptParts = Record<PromptField, string>;

function jobToSaved(job: VideoJob): Partial<SavedVideo> {
  return {
    status: job.status,
    url: videoJobUrl(job),
    expiresAt: job.expires_at,
    cost: job.usage?.cost ?? undefined,
    error: job.error,
  };
}

function Chips<T extends string | number>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: T[];
  value: T | null;
  onChange: (value: T) => void;
}) {
  if (!options.length) return null;

  return (
    <div>
      <div className="mb-1.5 mt-4 text-sm text-muted-foreground">
        {label}
      </div>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <button
            key={String(option)}
            type="button"
            onClick={() => onChange(option)}
            aria-pressed={value === option}
            className={cn(
              "min-h-11 rounded-lg border border-border px-3 text-sm hover:bg-accent",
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

type VideoSubTab = "generate" | "studio" | "edit";

function VideoPage() {
  const [activeSubTab, setActiveSubTab] = useState<VideoSubTab>("generate");
  const [models, setModels] = useState<VideoModel[]>([]);
  const [loadingModels, setLoadingModels] = useState(true);
  const [modelId, setModelId] = useState("");
  const [prompt, setPrompt] = useState("");
  const [generation, setGeneration] = useState<GenerationSettings>({ ...EMPTY_GENERATION });
  const [demoMode, setDemoMode] = useState(false);
  const [demoPreview, setDemoPreview] = useState<{ prompt: string; aspect: string; images: { label: string; image: { name: string; dataUrl: string } }[] } | null>(null);
  const advancedSelected = hasGenerationSettings(generation);
  useEffect(() => { setDemoMode(isMockMode()); }, []);

  const [showPromptBuilder, setShowPromptBuilder] = useState(false);
  const [promptParts, setPromptParts] = useState<PromptParts>({
    subject: "",
    action: "",
    environment: "",
    style: "",
    lighting: "",
    camera: "",
  });

  const [narrationDraft, setNarrationDraft] = useState("");
  const [narrationRate, setNarrationRate] = useState(1);
  const [duration, setDuration] = useState<number | null>(null);
  const [aspect, setAspect] = useState<string | null>(null);
  const [resolution, setResolution] = useState<string | null>(null);
  const [audio, setAudio] = useState(false);

  const [image, setImage] = useState<{
    name: string;
    dataUrl: string;
  } | null>(null);

  const [preparingExtension, setPreparingExtension] =
    useState<string | null>(null);

  const [extensionSource, setExtensionSource] =
    useState<string | null>(null);

  const extensionLock = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [videos, setVideos] = useState<SavedVideo[]>([]);
  const [now, setNow] = useState(Date.now());
  const [picked, setPicked] = useState<string[]>([]);

  const videosRef = useRef<SavedVideo[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  const buildPrompt = () => {
    const text = PROMPT_FIELDS
      .map(({ key, label }) => {
        const value = promptParts[key].trim();
        return value ? `${label}: ${value}` : "";
      })
      .filter(Boolean)
      .join(". ");

    if (!text) {
      toast.error("מלא לפחות שדה אחד לבניית התיאור");
      return;
    }

    if (
      prompt.trim() &&
      !window.confirm(
        "להחליף את התיאור הקיים בתיאור מהשדות?",
      )
    ) {
      return;
    }

    setPrompt(text);
    toast.success(
      "התיאור הורכב — אפשר לערוך אותו לפני היצירה",
    );
  };

  const update = (
    id: string,
    patch: Partial<SavedVideo>,
  ) => {
    setVideos((previous) => {
      const next = previous.map((video) =>
        video.id === id ? { ...video, ...patch } : video,
      );
      saveVideos(next);
      return next;
    });
  };

  useEffect(() => {
    videosRef.current = videos;
  }, [videos]);

  useEffect(() => {
    let stopped = false;

    const saved = loadVideos();
    videosRef.current = saved;
    setVideos(saved);

    const backfill = saved.filter(
      (video) =>
        video.status === "completed" &&
        (
          !video.url ||
          (
            video.expiresAt != null &&
            video.expiresAt * 1000 < Date.now()
          )
        ),
    );

    for (const video of backfill) {
      getVideo(video.id)
        .then((job) => {
          if (!stopped && videoJobUrl(job)) {
            update(video.id, jobToSaved(job));
          }
        })
        .catch(() => {});
    }

    return () => {
      stopped = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    getVideoModels()
      .then((list) => {
        const sorted = [...list].sort(
          (a, b) =>
            (minPrice(a) ?? 99) -
            (minPrice(b) ?? 99),
        );

        setModels(sorted);

        if (sorted[0]) {
          setModelId(
            (current) => current || sorted[0]!.id,
          );
        }
      })
      .catch((error) =>
        toast.error(
          error instanceof Error
            ? error.message
            : "טעינת מודלי הווידאו נכשלה",
        ),
      )
      .finally(() => setLoadingModels(false));
  }, []);

  const model = useMemo(
    () => models.find((candidate) => candidate.id === modelId),
    [models, modelId],
  );

  const [modelQuery, setModelQuery] = useState("");
  const [modelOpen, setModelOpen] = useState(false);
  const [modelFamily, setModelFamily] = useState("הכל");

  const families = useMemo(() => {
    const set = new Set(models.map(familyOf));
    return ["הכל", ...Array.from(set).sort()];
  }, [models]);

  const filteredModels = useMemo(() => {
    const query = modelQuery.trim().toLowerCase();
    return models.filter(
      (candidate) =>
        (modelFamily === "הכל" || familyOf(candidate) === modelFamily) &&
        (!query || candidate.name.toLowerCase().includes(query)),
    );
  }, [models, modelFamily, modelQuery]);

  useEffect(() => {
    if (!model) return;

    setDuration(model.supported_durations?.[0] ?? null);
    setAspect(model.supported_aspect_ratios?.[0] ?? null);
    setResolution(model.supported_resolutions?.[0] ?? null);
    setAudio(false);

    if (!model.supported_frame_images?.includes("first_frame")) {
      setImage(null);
      setExtensionSource(null);
    }
  }, [model]);

  const pps = model
    ? videoPricePerSecond(
        model,
        resolution ?? undefined,
        audio,
      )
    : null;

  const estimate =
    pps != null && duration ? pps * duration : null;

  const totalSpent = videos.reduce(
    (sum, video) =>
      sum + (
        typeof video.cost === "number"
          ? video.cost
          : 0
      ),
    0,
  );

  const anyActive = videos.some((video) =>
    ACTIVE.includes(video.status),
  );

  const isUsable = (video: SavedVideo) =>
    video.status === "completed" &&
    !!video.url &&
    !(
      video.expiresAt != null &&
      video.expiresAt * 1000 < now
    );

  const togglePick = (id: string) => {
    setPicked((previous) =>
      previous.includes(id)
        ? previous.filter((item) => item !== id)
        : [...previous, id],
    );
  };

  useEffect(() => {
    setPicked((previous) =>
      previous.filter((id) =>
        videos.some((video) => video.id === id),
      ),
    );
  }, [videos]);

  const seqClips: SeqClip[] = picked.flatMap((id) => {
    const video = videos.find((item) => item.id === id);

    return video && video.url
      ? [{
          id: video.id,
          title:
            video.prompt ||
            (video.withImage ? "סרטון מתמונה" : "סרטון"),
          url: video.url,
          seconds: video.duration,
        }]
      : [];
  });

  const moveClip = (index: number, direction: -1 | 1) => {
    setPicked((previous) => {
      const target = index + direction;
      if (target < 0 || target >= previous.length) {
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

  useEffect(() => {
    let stopped = false;

    const tick = async () => {
      for (
        const video of videosRef.current.filter((item) =>
          ACTIVE.includes(item.status),
        )
      ) {
        if (stopped) return;

        try {
          const job = await getVideo(video.id);
          update(video.id, jobToSaved(job));

          if (job.status === "completed") {
            toast.success("הסרטון מוכן 🎬");
          }

          if (job.status === "failed") {
            toast.error(
              `הסרטון נכשל${job.error ? `: ${job.error}` : ""}`,
            );
          }
        } catch {
          // Retry status checks on the next tick.
        }
      }
    };

    void tick();

    const timer = setInterval(() => {
      void tick();
    }, 6000);

    return () => {
      stopped = true;
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!anyActive) return;

    const timer = setInterval(
      () => setNow(Date.now()),
      1000,
    );

    return () => clearInterval(timer);
  }, [anyActive]);

  const onImage = (file: File | undefined) => {
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      toast.error("אפשר לצרף רק תמונה");
      return;
    }

    if (file.size > MAX_IMAGE_BYTES) {
      toast.error("התמונה גדולה מ־5MB");
      return;
    }

    const reader = new FileReader();

    reader.onload = () => {
      setImage({
        name: file.name,
        dataUrl: String(reader.result),
      });
      setExtensionSource(null);
    };

    reader.onerror = () =>
      toast.error("קריאת התמונה נכשלה");

    reader.readAsDataURL(file);
  };

  const submit = async () => {
    if (!model || submitting || extensionLock.current || advancedSelected) return;

    const text = prompt.trim();

    if (extensionSource && !text) {
      toast.error("כתוב מה יקרה בהמשך הסרטון");
      return;
    }

    if (!text && !image) {
      toast.error("כתוב תיאור לסרטון");
      return;
    }

    const estimateText =
      estimate != null ? usd(estimate) : "לא ידועה";

    if (
      !window.confirm(
        `ליצור סרטון עם ${model.name}?\nעלות משוערת: ${estimateText}`,
      )
    ) {
      return;
    }

    setSubmitting(true);

    try {
      const job = await createVideo({
        model: model.id,
        ...(text ? { prompt: text } : {}),
        ...(duration ? { duration } : {}),
        ...(aspect ? { aspect_ratio: aspect } : {}),
        ...(resolution ? { resolution } : {}),
        ...(model.generate_audio
          ? { generate_audio: audio }
          : {}),
        ...(image
          ? {
              frame_images: [{
                type: "image_url" as const,
                image_url: { url: image.dataUrl },
                frame_type: "first_frame" as const,
              }],
            }
          : {}),
      });

      const video: SavedVideo = {
        voiceover: {
          ...DEFAULT_VOICEOVER,
          narration: narrationDraft,
          rate: narrationRate,
        },
        id: job.id,
        model: model.id,
        modelName: model.name,
        prompt: text,
        duration,
        aspect: aspect ?? "",
        resolution: resolution ?? "",
        audio: !!(model.generate_audio && audio),
        withImage: !!image,
        createdAt: Date.now(),
        status: job.status,
        estimate,
      };

      setVideos((previous) => {
        const next = [video, ...previous];
        saveVideos(next);
        return next;
      });

      toast.success(
        "הסרטון בתהליך — בדרך כלל לוקח 1–5 דקות",
      );
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "יצירת הסרטון נכשלה",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const prepareExtension = async (
    source: SavedVideo,
    automatic = false,
  ) => {
    if (extensionLock.current || submitting) return;

    const target =
      model?.supported_frame_images?.includes("first_frame")
        ? model
        : models.find(
            (candidate) =>
              candidate.id === source.model &&
              candidate.supported_frame_images?.includes(
                "first_frame",
              ),
          ) ??
          models.find((candidate) =>
            candidate.supported_frame_images?.includes(
              "first_frame",
            ),
          );

    if (!target) {
      toast.error("לא נמצא מודל שתומך בתמונת פתיחה");
      return;
    }

    extensionLock.current = true;
    setPreparingExtension(source.id);

    try {
      const dataUrl = await getVideoLastFrame(source.id);

      if (
        typeof dataUrl !== "string" ||
        !dataUrl.startsWith("data:image/") ||
        !dataUrl.includes(";base64,")
      ) {
        throw new Error(
          "השרת לא החזיר תמונת פריים תקינה",
        );
      }

      const encoded = dataUrl.slice(
        dataUrl.indexOf(",") + 1,
      );

      const bytes =
        Math.floor(encoded.length * 3 / 4) -
        (
          encoded.endsWith("==")
            ? 2
            : encoded.endsWith("=")
              ? 1
              : 0
        );

      if (bytes > MAX_IMAGE_BYTES) {
        throw new Error("תמונת הפריים גדולה מ־5MB");
      }

      setModelId(target.id);
      setImage({
        name: "הפריים האחרון של הסרטון",
        dataUrl,
      });

      setPrompt(
        automatic
          ? [
              "Continue naturally from the supplied starting frame, which is the final frame of the previous clip.",
              source.prompt.trim()
                ? `Previous clip description (context only; do not restart or replay it): ${source.prompt.trim()}`
                : "",
              "Show the next small, plausible moment in the same scene. Preserve the visible characters, clothing, objects, setting, lighting and visual style.",
              "Start exactly from the supplied frame. Avoid a new establishing shot, sudden cuts, scene changes or introducing new characters. Keep movement smooth and physically plausible.",
              "The original motion and audio are not supplied; do not assume an exact match to them. Do not add on-screen text.",
            ]
              .filter(Boolean)
              .join("\n\n")
          : "",
      );

      setShowPromptBuilder(false);
      setExtensionSource(source.id);

      toast.success(
        automatic
          ? "תיאור המשך אוטומטי הוכן. בדוק אותו ואת ההגדרות ולחץ על צור סרטון"
          : "הפריים נטען. כתוב מה יקרה בהמשך ובדוק את ההגדרות לפני יצירה",
      );

      document.getElementById("video-prompt")?.focus();
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "חילוץ הפריים האחרון נכשל",
      );
    } finally {
      extensionLock.current = false;
      setPreparingExtension(null);
    }
  };

  const remove = (id: string) => {
    if (!window.confirm("להסיר את הסרטון מהרשימה?")) return;

    setVideos((previous) => {
      const next = previous.filter(
        (video) => video.id !== id,
      );
      saveVideos(next);
      return next;
    });
  };

  return (
    <>
      <PageHeader title="סרטונים" />
      <CreateTabs />

      <div className="flex-1 overflow-y-auto">
        <div
          className="mx-auto flex max-w-6xl gap-2 overflow-x-auto border-b border-border px-4 pt-3 md:px-6"
          role="tablist"
          aria-label="סוג יצירה"
        >
          <button
            type="button"
            role="tab"
            id="video-subtab-generate"
            aria-selected={activeSubTab === "generate"}
            aria-controls="video-subpanel-generate"
            tabIndex={activeSubTab === "generate" ? 0 : -1}
            onClick={() => setActiveSubTab("generate")}
            className={cn(
              "min-h-11 shrink-0 whitespace-nowrap rounded-t-lg border-b-2 px-4 text-sm font-medium",
              activeSubTab === "generate"
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            יצירת וידאו מטקסט
          </button>

          <button
            type="button"
            role="tab"
            id="video-subtab-studio"
            aria-selected={activeSubTab === "studio"}
            aria-controls="video-subpanel-studio"
            tabIndex={activeSubTab === "studio" ? 0 : -1}
            onClick={() => setActiveSubTab("studio")}
            className={cn(
              "min-h-11 shrink-0 whitespace-nowrap rounded-t-lg border-b-2 px-4 text-sm font-medium",
              activeSubTab === "studio"
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            קול, שפתיים וסאונד
          </button>

          <button
            type="button"
            role="tab"
            id="video-subtab-edit"
            aria-selected={activeSubTab === "edit"}
            aria-controls="video-subpanel-edit"
            tabIndex={activeSubTab === "edit" ? 0 : -1}
            onClick={() => setActiveSubTab("edit")}
            className={cn(
              "min-h-11 shrink-0 whitespace-nowrap rounded-t-lg border-b-2 px-4 text-sm font-medium",
              activeSubTab === "edit"
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            עריכת וידאו
          </button>
        </div>

        <div
          id="video-subpanel-edit"
          role="tabpanel"
          aria-labelledby="video-subtab-edit"
          hidden={activeSubTab !== "edit"}
        >
          {activeSubTab === "edit" && <VideoEditor />}
        </div>

        <div
          id="video-subpanel-studio"
          role="tabpanel"
          aria-labelledby="video-subtab-studio"
          hidden={activeSubTab !== "studio"}
        >
          <VideoAudioStudio />
        </div>

        <div
          id="video-subpanel-generate"
          role="tabpanel"
          aria-labelledby="video-subtab-generate"
          hidden={activeSubTab !== "generate"}
        >
        <div className="mx-auto grid max-w-6xl gap-4 p-4 md:p-6 lg:grid-cols-2">
          <section className="min-w-0 h-fit rounded-xl border border-border bg-card p-4">
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <Clapperboard className="size-5" />
              סרטון חדש
            </h2>

            <div className="mt-4" dir="rtl">
              <button
                type="button"
                aria-expanded={showPromptBuilder}
                aria-controls="video-prompt-builder"
                onClick={() =>
                  setShowPromptBuilder((value) => !value)
                }
                className="min-h-11 rounded-lg border border-border px-3 text-sm hover:bg-accent"
              >
                {showPromptBuilder
                  ? "סגור בניית תיאור"
                  : "בנה תיאור בעזרת שדות"}
              </button>

              <div
                id="video-prompt-builder"
                hidden={!showPromptBuilder}
              >
                <div className="mt-3 rounded-lg border border-border bg-muted/30 p-3">
                  <p className="mb-3 text-sm text-muted-foreground">
                    מלא את השדות הרצויים. אפשר להשאיר שדות ריקים.
                  </p>

                  <div className="grid gap-3 sm:grid-cols-2">
                    {PROMPT_FIELDS.map(
                      ({ key, label, placeholder }) => (
                        <div key={key}>
                          <label
                            htmlFor={`video-part-${key}`}
                            className="mb-1 block text-sm"
                          >
                            {label}
                          </label>

                          <input
                            id={`video-part-${key}`}
                            type="text"
                            value={promptParts[key]}
                            placeholder={placeholder}
                            onChange={(event) =>
                              setPromptParts((current) => ({
                                ...current,
                                [key]: event.target.value,
                              }))
                            }
                            className="min-h-11 w-full rounded-lg border border-input bg-background px-3 text-base"
                          />
                        </div>
                      ),
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={buildPrompt}
                    className="mt-3 min-h-11 rounded-lg border border-border bg-background px-4 text-sm hover:bg-accent"
                  >
                    הרכב תיאור בשדה למטה
                  </button>

                  <p className="mt-2 text-xs text-muted-foreground">
                    הכפתור מכין טקסט בלבד. ליצירת הסרטון לחץ על
                    ״צור סרטון״.
                  </p>
                </div>
              </div>
            </div>

            {extensionSource && image && (
              <div
                className="mt-4 rounded-lg border border-border bg-muted/30 p-3 text-sm"
                role="status"
              >
                <p className="font-medium">
                  המשך מהפריים האחרון
                </p>
                <p className="mt-1 text-muted-foreground">
                  כתוב מה יקרה בהמשך. ייווצר קטע חדש בתשלום
                  לפי ההגדרות שבחרת. התנועה והקול עשויים
                  להשתנות. לאחר היצירה אפשר לסמן את המקור
                  ואת ההמשך ולחבר לרצף.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setImage(null);
                    setExtensionSource(null);
                  }}
                  className="mt-2 min-h-11 rounded-lg border border-border px-3 hover:bg-accent"
                >
                  בטל שימוש בפריים
                </button>
              </div>
            )}

            <label
              className="mb-1.5 mt-4 block text-sm text-muted-foreground"
              htmlFor="video-prompt"
            >
              תיאור
            </label>

            <textarea
              id="video-prompt"
              value={prompt}
              onChange={(event) =>
                setPrompt(event.target.value)
              }
              rows={3}
              placeholder="רחפן טס מעל חוף תל אביב בשקיעה, תנועת מצלמה איטית"
              className="w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-base outline-none"
            />

            <VideoGenerationControls value={generation} onChange={setGeneration} disabled={submitting} demoMode={demoMode} />

            <button
              type="button"
              onClick={() => setModelOpen((open) => !open)}
              aria-expanded={modelOpen}
              className="mt-4 flex min-h-11 w-full items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-start hover:bg-accent"
            >
              <span className="flex min-w-0 flex-col items-start">
                <span className="text-sm text-muted-foreground">מודל</span>
                <span className="truncate text-sm font-medium">
                  {model?.name ?? "בחר מודל"}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-2">
                {!loadingModels && (
                  <span className="text-xs text-muted-foreground">
                    {models.length} זמינים
                  </span>
                )}
                <ChevronDown
                  className={cn(
                    "size-4 text-muted-foreground transition-transform",
                    modelOpen && "rotate-180",
                  )}
                />
              </span>
            </button>

            {modelOpen && (
              <div className="mt-2 space-y-2">
                <label htmlFor="video-model-search" className="sr-only">
                  חיפוש מודל
                </label>
                <input
                  id="video-model-search"
                  type="text"
                  value={modelQuery}
                  onChange={(event) => setModelQuery(event.target.value)}
                  placeholder="חיפוש מודל..."
                  disabled={loadingModels}
                  className="min-h-11 w-full rounded-lg border border-input bg-background px-3 text-base"
                />

                <div
                  className="flex flex-wrap gap-2"
                  role="group"
                  aria-label="סינון לפי ספק"
                >
                  {families.map((family) => (
                    <button
                      key={family}
                      type="button"
                      aria-pressed={modelFamily === family}
                      onClick={() => setModelFamily(family)}
                      className={cn(
                        "min-h-9 rounded-full border border-border px-3 text-xs hover:bg-accent",
                        modelFamily === family &&
                          "border-primary bg-accent font-medium",
                      )}
                    >
                      {family}
                    </button>
                  ))}
                </div>

                {loadingModels ? (
                  <p className="text-sm text-muted-foreground">
                    טוען מודלים…
                  </p>
                ) : filteredModels.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    לא נמצאו מודלים תואמים
                  </p>
                ) : (
                  <div className="divide-y divide-border overflow-hidden rounded-lg border border-border">
                    {filteredModels.map((candidate) => {
                      const price = minPrice(candidate);
                      const selected = candidate.id === modelId;

                      return (
                        <button
                          key={candidate.id}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => {
                            setModelId(candidate.id);
                            setModelOpen(false);
                          }}
                          className={cn(
                            "flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2.5 text-start hover:bg-accent",
                            selected && "bg-accent",
                          )}
                        >
                          <span
                            className={cn(
                              "truncate text-sm",
                              selected && "font-medium",
                            )}
                          >
                            {candidate.name}
                          </span>
                          {price != null ? (
                            <span className="shrink-0 text-xs text-muted-foreground">
                              <bdi dir="ltr">{`מ־$${price.toFixed(3)}/שנ׳`}</bdi>
                            </span>
                          ) : (
                            <span className="shrink-0 text-xs text-muted-foreground">
                              מחיר לפי טוקנים
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {model?.description && (
              <p className="mt-2 line-clamp-2 text-xs text-muted-foreground">
                {model.description}
              </p>
            )}

            {model && (
              <>
                {!!model.supported_durations?.length && (
                  <div className="mt-4">
                    <label
                      htmlFor="video-duration"
                      className="mb-1.5 block text-sm text-muted-foreground"
                    >
                      משך הסרטון
                    </label>

                    <select
                      id="video-duration"
                      value={duration ?? ""}
                      onChange={(event) => {
                        const next = Number(event.target.value);

                        if (
                          model.supported_durations?.includes(next)
                        ) {
                          setDuration(next);
                        }
                      }}
                      className="min-h-11 w-full rounded-lg border border-input bg-background px-3 text-base"
                      dir="rtl"
                    >
                      {duration == null && (
                        <option value="" disabled>
                          בחר משך
                        </option>
                      )}

                      {model.supported_durations.map((seconds) => (
                        <option key={seconds} value={seconds}>
                          {seconds} שניות
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <Chips
                  label="יחס"
                  options={model.supported_aspect_ratios ?? []}
                  value={aspect}
                  onChange={setAspect}
                />

                <Chips
                  label="רזולוציה"
                  options={model.supported_resolutions ?? []}
                  value={resolution}
                  onChange={setResolution}
                />

                <div className="mb-1.5 mt-4 text-sm text-muted-foreground">
                  אפשרויות
                </div>

                <div className="flex flex-wrap gap-2">
                  {model.generate_audio && (
                    <button
                      type="button"
                      aria-pressed={audio}
                      onClick={() => setAudio(!audio)}
                      className={cn(
                        "min-h-11 rounded-lg border border-border px-3 text-sm hover:bg-accent",
                        audio &&
                          "border-primary bg-accent font-medium",
                      )}
                    >
                      🔊 עם קול
                    </button>
                  )}

                  {model.supported_frame_images?.includes(
                    "first_frame",
                  ) && (
                    image ? (
                      <span className="flex min-h-11 items-center gap-2 rounded-lg border border-border bg-muted ps-2 text-sm">
                        <img
                          src={image.dataUrl}
                          alt=""
                          className="size-8 rounded object-cover"
                        />

                        <span className="max-w-32 truncate">
                          {image.name}
                        </span>

                        <button
                          type="button"
                          aria-label="הסר תמונה"
                          onClick={() => {
                            setImage(null);
                            setExtensionSource(null);
                          }}
                          className="grid size-11 place-items-center"
                        >
                          <X className="size-4" />
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => fileRef.current?.click()}
                        className="flex min-h-11 items-center gap-1.5 rounded-lg border border-border px-3 text-sm hover:bg-accent"
                      >
                        <ImagePlus className="size-4" />
                        תמונת פתיחה
                      </button>
                    )
                  )}

                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={(event) => {
                      onImage(event.target.files?.[0]);
                      event.target.value = "";
                    }}
                  />
                </div>
              </>
            )}

            <details className="mt-4 rounded-lg border border-border p-3">
              <summary className="cursor-pointer text-sm font-medium">
                תכנון קריינות לסרטון
              </summary>

              <NarrationEditor
                value={narrationDraft}
                onChange={setNarrationDraft}
                duration={duration}
                rate={narrationRate}
                onRateChange={setNarrationRate}
                disabled={submitting}
              />

              <p className="mt-2 text-xs text-muted-foreground">
                הטקסט נשמר עם הסרטון. לאחר שהסרטון מוכן,
                פתח את סעיף הקריינות שלו והפק גרסה עם קול.
                יצירת הסרטון הראשונית אינה מפיקה את הקריינות הזו.
              </p>
            </details>

            <div className="mt-5 flex items-center gap-3">
              <div className="flex-1 text-sm text-muted-foreground">
                עלות משוערת:{" "}
                <bdi
                  dir="ltr"
                  className="font-medium text-foreground"
                >
                  {estimate != null ? usd(estimate) : "—"}
                </bdi>
              </div>

              <Button
                type="button"
                onClick={() => {
                  if (advancedSelected) {
                    if (!prompt.trim() && !image) { toast.error("כתוב תיאור או העלה תמונת פתיחה"); return; }
                    if (generation.lastFrame && !image) { toast.error("העלה גם תמונת פתיחה לחיבור בין פריימים"); return; }
                    setDemoPreview({
                      prompt: composeGenerationPrompt(prompt, generation),
                      aspect: aspect ?? "16:9",
                      images: [
                        ...(image ? [{ label: "תמונת פתיחה", image }] : []),
                        ...(generation.lastFrame ? [{ label: "תמונת סיום", image: generation.lastFrame }] : []),
                        ...(generation.character ? [{ label: "תמונת דמות", image: generation.character }] : []),
                      ],
                    });
                  } else void submit();
                }}
                disabled={
                  !model ||
                  submitting ||
                  preparingExtension !== null
                }
                className="flex min-h-11 items-center gap-2 rounded-lg bg-send px-5 font-medium text-send-foreground disabled:opacity-50"
              >
                {submitting && (
                  <Loader2 className="size-4 animate-spin" />
                )}
                {advancedSelected ? "הצג הדגמה" : "צור סרטון"}
              </Button>
            </div>
            {advancedSelected && <p className="mt-2 text-xs text-muted-foreground">הדגמה בלבד · ללא חיוב וללא שליחה לשרת</p>}
            {demoPreview && <div className="mt-5 border-t border-border pt-4" aria-label="תצוגת הדגמת בימוי">
              <div className="flex items-center justify-between gap-2"><h3 className="text-sm font-semibold">תצוגת הדגמה · <bdi>{demoPreview.aspect}</bdi></h3><Button type="button" variant="ghost" size="icon" className="size-11" aria-label="סגור הדגמה" onClick={() => setDemoPreview(null)}><X /></Button></div>
              <video src={generationDemo.url} controls preload="metadata" className="mt-2 aspect-video w-full rounded-md bg-muted" />
              <p className="mt-2 text-xs text-muted-foreground">{generationDemo.label}</p>
              {demoPreview.images.length > 0 && <div className="mt-3 flex flex-wrap gap-3">{demoPreview.images.map(({ label, image: reference }) => <figure key={label} className="w-20"><img src={reference.dataUrl} alt={label} className="aspect-square w-full rounded-md border border-border object-contain" /><figcaption className="mt-1 text-xs">{label}</figcaption></figure>)}</div>}
              <details className="mt-3"><summary className="min-h-11 cursor-pointer text-sm">תיאור ההפקה שהוכן</summary><p dir="auto" className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{demoPreview.prompt}</p></details>
            </div>}
          </section>

          {picked.length > 0 && (
            <SequenceBuilder
              clips={seqClips}
              onMove={moveClip}
              onRemove={(id) =>
                setPicked((previous) =>
                  previous.filter((item) => item !== id),
                )
              }
              onClear={() => setPicked([])}
            />
          )}

          <section className="rounded-xl border border-border bg-card p-4">
            <div className="flex items-center gap-2">
              <h2 className="flex-1 text-lg font-semibold">
                הסרטונים שלי
              </h2>

              {totalSpent > 0 && (
                <span className="text-xs text-muted-foreground">
                  סה״כ:{" "}
                  <bdi dir="ltr">{usd(totalSpent)}</bdi>
                </span>
              )}
            </div>

            {videos.length === 0 && (
              <p className="mt-4 text-sm text-muted-foreground">
                עוד לא יצרת סרטונים. כתוב תיאור ולחץ
                ״צור סרטון״.
              </p>
            )}

            <ul className="mt-2 divide-y divide-border">
              {videos.map((video) => {
                const expired =
                  video.expiresAt != null &&
                  video.expiresAt * 1000 < now;

                return (
                  <li key={video.id} className="py-3">
                    {video.status === "completed" &&
                      video.url &&
                      !expired && (
                        <video
                          src={video.url}
                          controls
                          preload="metadata"
                          className="mb-2 w-full rounded-lg bg-black"
                        />
                      )}

                    {isUsable(video) && (
                      <div className="mb-2 flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={
                            preparingExtension !== null ||
                            submitting ||
                            loadingModels
                          }
                          onClick={() => {
                            void prepareExtension(video);
                          }}
                          className="mb-2 flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 text-sm hover:bg-accent disabled:opacity-50"
                        >
                          {preparingExtension === video.id && (
                            <Loader2 className="size-4 animate-spin" />
                          )}
                          {preparingExtension === video.id
                            ? "מחלץ פריים אחרון…"
                            : "המשך מהפריים האחרון"}
                        </button>

                        <button
                          type="button"
                          disabled={
                            preparingExtension !== null ||
                            submitting ||
                            loadingModels
                          }
                          onClick={() => {
                            void prepareExtension(video, true);
                          }}
                          className="mb-2 min-h-11 rounded-lg border border-border px-3 text-sm hover:bg-accent disabled:opacity-50"
                        >
                          המשך אוטומטי
                        </button>
                      </div>
                    )}

                    <div className="flex items-start gap-2">
                      {isUsable(video) && (
                        <label
                          className="grid size-11 shrink-0 cursor-pointer place-items-center"
                          title="הוסף לרצף"
                        >
                          <input
                            type="checkbox"
                            checked={picked.includes(video.id)}
                            onChange={() => togglePick(video.id)}
                            aria-label="הוסף לרצף"
                            className="size-5 accent-primary"
                          />
                        </label>
                      )}

                      <div className="min-w-0 flex-1">
                        <div className="line-clamp-2 text-sm">
                          {video.prompt ||
                            (
                              video.withImage
                                ? "סרטון מתמונה"
                                : "—"
                            )}
                        </div>

                        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
                          <span>{video.modelName}</span>

                          {video.duration && (
                            <span>· {video.duration} שנ׳</span>
                          )}

                          {video.aspect && (
                            <span>· {video.aspect}</span>
                          )}

                          {typeof video.cost === "number" ? (
                            <span>
                              · <bdi dir="ltr">{usd(video.cost)}</bdi>
                            </span>
                          ) : video.estimate != null ? (
                            <span>
                              · ~
                              <bdi dir="ltr">
                                {usd(video.estimate)}
                              </bdi>
                            </span>
                          ) : null}

                          <span>·</span>

                          {ACTIVE.includes(video.status) ? (
                            <span className="flex items-center gap-1 text-amber-600 dark:text-amber-400">
                              <Loader2 className="size-3 animate-spin" />
                              {STATUS_TXT[video.status]}…{" "}
                              {elapsed(video.createdAt, now)}
                            </span>
                          ) : video.status === "completed" ? (
                            <span
                              className={
                                expired
                                  ? "text-muted-foreground"
                                  : "text-emerald-600 dark:text-emerald-400"
                              }
                            >
                              {expired
                                ? "הקישור פג"
                                : STATUS_TXT.completed}
                            </span>
                          ) : (
                            <span className="flex items-center gap-1 text-destructive">
                              <AlertCircle className="size-3" />
                              {STATUS_TXT[video.status]}
                            </span>
                          )}
                        </div>

                        {video.error && (
                          <div className="mt-0.5 text-xs text-destructive">
                            {video.error}
                          </div>
                        )}
                      </div>

                      {video.status === "completed" &&
                        video.url &&
                        !expired && (
                          <a
                            href={video.url}
                            download
                            target="_blank"
                            rel="noopener"
                            aria-label="הורד סרטון"
                            className="grid size-11 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-accent"
                          >
                            <Download className="size-4" />
                          </a>
                        )}

                      <button
                        type="button"
                        onClick={() => remove(video.id)}
                        aria-label="הסר מהרשימה"
                        className="grid size-11 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-accent"
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </div>

                    {isUsable(video) && (
                      <VideoVoiceover
                        key={video.id}
                        jobId={video.id}
                        duration={video.duration}
                        value={video.voiceover}
                        onChange={(voiceover) =>
                          update(video.id, { voiceover })
                        }
                      />
                    )}
                  </li>
                );
              })}
            </ul>

            {videos.some(
              (video) => video.status === "completed",
            ) && (
              <p className="mt-2 text-xs text-muted-foreground">
                קישורי הסרטונים זמניים — הורד סרטון שאתה רוצה
                לשמור. סמן כמה סרטונים כדי לחבר אותם לסרט אחד.
              </p>
            )}
          </section>
        </div>
        </div>
      </div>
    </>
  );
}
