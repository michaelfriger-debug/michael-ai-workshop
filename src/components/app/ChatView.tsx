  // ---------- Voice input (browser speech recognition, Hebrew) ----------
  const recRef = useRef<SpeechRec | null>(null);
  const baseTextRef = useRef("");
  const wantRef = useRef(false);
  const toggleMic = () => {
    if (listening) { wantRef.current = false; recRef.current?.stop(); return; }
    const Ctor = getSpeechRecognition();
    if (!Ctor) { toast.error("הדפדפן לא תומך בהקלטה קולית. נסה Chrome או Edge."); return; }
    const isAndroid = /Android/i.test(navigator.userAgent);
    baseTextRef.current = text.trim() ? text.replace(/\s*$/, " ") : "";
    wantRef.current = true;
    let emptyRuns = 0;
    const startOne = () => {
      const rec = new Ctor();
      rec.lang = "he-IL";
      rec.continuous = !isAndroid;
      rec.interimResults = true;
      let session = "";
      rec.onresult = (e) => {
        let s = "";
        for (let i = 0; i < e.results.length; i++) s += e.results[i]![0].transcript;
        session = s.trim();
        setText(baseTextRef.current + session);
      };
      rec.onerror = (e) => {
        if (e.error === "not-allowed" || e.error === "service-not-allowed") { wantRef.current = false; toast.error("אין הרשאה למיקרופון. אשר גישה למיקרופון בדפדפן."); }
        else if (e.error !== "no-speech" && e.error !== "aborted") { wantRef.current = false; toast.error("ההקלטה נכשלה. נסה שוב."); }
      };
      rec.onend = () => {
        if (session) { baseTextRef.current += session + " "; emptyRuns = 0; } else emptyRuns++;
        if (wantRef.current && emptyRuns < 2) { try { startOne(); return; } catch { /* fall through */ } }
        wantRef.current = false; setListening(false); recRef.current = null;
      };
      recRef.current = rec;
      rec.start();
    };
    try { startOne(); setListening(true); } catch { wantRef.current = false; toast.error("לא ניתן להתחיל הקלטה"); }
  };
  useEffect(() => () => { wantRef.current = false; recRef.current?.stop(); }, []);
