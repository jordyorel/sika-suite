import { useEffect, useRef, useState } from "react";
import { Camera, CameraOff } from "lucide-react";

type DetectedCode = { rawValue: string };
type Detector = { detect: (source: HTMLVideoElement) => Promise<DetectedCode[]> };
type DetectorConstructor = new (options: { formats: string[] }) => Detector;

export function QrCameraScanner({ onDetected }: { onDetected: (value: string) => void }) {
  const [status, setStatus] = useState<"idle" | "scanning" | "unsupported" | "error">("idle");
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const detectorRef = useRef<Detector | null>(null);
  const activeRef = useRef(false);

  const stop = () => {
    activeRef.current = false;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    detectorRef.current = null;
    setStatus("idle");
  };

  useEffect(() => () => {
    activeRef.current = false;
    streamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  const start = async () => {
    const DetectorClass = (window as unknown as { BarcodeDetector?: DetectorConstructor }).BarcodeDetector;
    if (!DetectorClass || !navigator.mediaDevices?.getUserMedia) {
      setStatus("unsupported");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) {
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        setStatus("error");
        return;
      }
      video.srcObject = stream;
      await video.play();
      detectorRef.current = new DetectorClass({ formats: ["qr_code"] });
      activeRef.current = true;
      setStatus("scanning");

      const scanFrame = async () => {
        if (!activeRef.current || !videoRef.current || !detectorRef.current) return;
        try {
          const codes = await detectorRef.current.detect(videoRef.current);
          const value = codes[0]?.rawValue;
          if (value) {
            activeRef.current = false;
            streamRef.current?.getTracks().forEach((track) => track.stop());
            streamRef.current = null;
            onDetected(value);
            setStatus("idle");
            return;
          }
          if (activeRef.current) window.setTimeout(() => void scanFrame(), 350);
        } catch {
          activeRef.current = false;
          streamRef.current?.getTracks().forEach((track) => track.stop());
          streamRef.current = null;
          setStatus("error");
        }
      };
      void scanFrame();
    } catch {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      setStatus("error");
    }
  };

  return (
    <div className="rounded-2xl border border-border/60 bg-card p-3 shadow-card">
      <video ref={videoRef} autoPlay muted playsInline className={status === "scanning" ? "aspect-video w-full rounded-xl bg-black object-cover" : "hidden"} />
      {status === "scanning" ? (
        <>
          <p className="mt-2 text-center text-xs text-muted-foreground">Placez le QR code dans le cadre.</p>
          <button type="button" onClick={stop} className="mt-3 flex w-full items-center justify-center gap-2 rounded-full border border-border px-4 py-2 text-sm font-bold"><CameraOff className="size-4" /> Arrêter la caméra</button>
        </>
      ) : (
        <>
          <button type="button" onClick={() => void start()} className="flex w-full items-center justify-center gap-2 rounded-full bg-primary px-4 py-3 text-sm font-bold text-primary-foreground"><Camera className="size-5" /> {status === "unsupported" ? "Caméra QR non prise en charge" : status === "error" ? "Réessayer le scan caméra" : "Scanner avec la caméra"}</button>
          {status === "unsupported" ? <p className="mt-2 text-xs text-muted-foreground">Ce navigateur ne prend pas en charge le scan QR natif. Utilisez la saisie manuelle ci-dessous.</p> : null}
          {status === "error" ? <p className="mt-2 text-xs text-destructive">La caméra n’a pas pu démarrer. Autorisez l’accès à la caméra ou saisissez la référence manuellement.</p> : null}
        </>
      )}
    </div>
  );
}
