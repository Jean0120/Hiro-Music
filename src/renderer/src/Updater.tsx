import { useCallback, useEffect, useRef, useState } from "react";
import { Download, RefreshCw, Sparkles } from "lucide-react";
import { supabase } from "./supabase";
import { Modal } from "./PlaylistDialog";
import {
  cleanVersionString,
  isNewerVersion,
  parseAppRelease,
  type AppRelease,
  type UpdatePlatform,
  type UpdateProgress,
} from "../../release";

declare const __APP_VERSION__: string;

const fallbackVersion =
  typeof __APP_VERSION__ === "string" && __APP_VERSION__.trim()
    ? cleanVersionString(__APP_VERSION__)
    : "1.3.0";

function formatMegabytes(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}

export type AppUpdaterState = {
  currentVersion: string;
  availableRelease: AppRelease | null;
  modalOpen: boolean;
  checking: boolean;
  downloading: boolean;
  awaitingPermission: boolean;
  progress: UpdateProgress;
  statusMessage: string;
  installMessage: string;
  installError: string;
  checkManually: () => Promise<void>;
  openModal: () => void;
  dismissModal: () => void;
  startUpdate: () => Promise<void>;
  retryPendingInstall: () => Promise<void>;
};

export function useAppUpdater(): AppUpdaterState {
  const platform: UpdatePlatform = window.runtime.electron
    ? "windows"
    : "android";

  const [currentVersion, setCurrentVersion] = useState(fallbackVersion);
  const [availableRelease, setAvailableRelease] = useState<AppRelease | null>(
    null,
  );
  const [modalOpen, setModalOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [awaitingPermission, setAwaitingPermission] = useState(false);
  const [progress, setProgress] = useState<UpdateProgress>({
    percent: 0,
    downloadedBytes: 0,
    totalBytes: 0,
  });
  const [statusMessage, setStatusMessage] = useState("");
  const [installMessage, setInstallMessage] = useState("");
  const [installError, setInstallError] = useState("");
  const mounted = useRef(true);
  const checkSeq = useRef(0);

  const queryReleases = useCallback(
    async (manual: boolean) => {
      const seq = ++checkSeq.current;
      if (manual) {
        setChecking(true);
        setStatusMessage("Buscando actualizaciones…");
      }
      try {
        const runtimeVer = await window.runtime
          .appVersion()
          .then((v) => (v ? cleanVersionString(v) : fallbackVersion))
          .catch(() => fallbackVersion);
        if (!mounted.current || seq !== checkSeq.current) return;
        setCurrentVersion(runtimeVer);

        const { data, error } = await supabase
          .from("app_releases")
          .select("*")
          .eq("platform", platform)
          .order("created_at", { ascending: false })
          .limit(1);

        if (!mounted.current || seq !== checkSeq.current) return;
        if (error) {
          if (manual) {
            setStatusMessage(
              "No se pudo comprobar si hay actualizaciones. Inténtalo de nuevo.",
            );
          }
          return;
        }

        const release = parseAppRelease(data, platform);
        if (release && isNewerVersion(release.version, runtimeVer)) {
          setAvailableRelease(release);
          setInstallError("");
          setInstallMessage("");
          setModalOpen(true);
          if (manual) {
            setStatusMessage(
              "Nueva versión disponible: v" + release.version + ".",
            );
          }
        } else {
          setAvailableRelease(null);
          if (manual) {
            setStatusMessage(
              "Ya tienes la última versión instalada (v" + runtimeVer + ").",
            );
          }
        }
      } catch {
        if (mounted.current && seq === checkSeq.current && manual) {
          setStatusMessage("No se pudo conectar para buscar actualizaciones.");
        }
      } finally {
        if (mounted.current && seq === checkSeq.current && manual) {
          setChecking(false);
        }
      }
    },
    [platform],
  );

  useEffect(() => {
    mounted.current = true;
    void queryReleases(false);
    const unsubscribe = window.runtime.onUpdateProgress((next) => {
      if (!mounted.current) return;
      setProgress(next);
    });
    return () => {
      mounted.current = false;
      unsubscribe();
    };
  }, [queryReleases]);

  const retryPendingInstall = useCallback(async () => {
    setInstallError("");
    const res = await window.runtime
      .resumePendingUpdate()
      .catch(() => ({ status: "none" as const }));
    if (!mounted.current) return;
    if (res.status === "installing") {
      setAwaitingPermission(false);
      setInstallMessage(
        "Instalador de Android abierto. Confirma la actualización en pantalla.",
      );
    } else if (res.status === "permission_required") {
      setInstallError(
        "Aún falta activar el permiso para instalar actualizaciones desde Hiro Music.",
      );
    }
  }, []);

  useEffect(() => {
    if (!awaitingPermission) return;
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void retryPendingInstall();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [awaitingPermission, retryPendingInstall]);

  const startUpdate = useCallback(async () => {
    if (!availableRelease || downloading) return;
    setDownloading(true);
    setAwaitingPermission(false);
    setInstallError("");
    setInstallMessage("Preparando descarga segura…");
    setProgress({ percent: 0, downloadedBytes: 0, totalBytes: 0 });

    try {
      let storagePath = availableRelease.file_path;
      let signed = await supabase.storage
        .from("releases")
        .createSignedUrl(storagePath, 3600);

      if (
        (signed.error || !signed.data?.signedUrl) &&
        storagePath.toLowerCase().startsWith("releases/")
      ) {
        storagePath = storagePath.slice("releases/".length);
        signed = await supabase.storage
          .from("releases")
          .createSignedUrl(storagePath, 3600);
      }

      if (
        (signed.error || !signed.data?.signedUrl) &&
        storagePath.includes("/")
      ) {
        const baseName = storagePath.split("/").pop();
        if (baseName) {
          signed = await supabase.storage
            .from("releases")
            .createSignedUrl(baseName, 3600);
        }
      }

      if (!mounted.current) return;
      if (signed.error || !signed.data?.signedUrl) {
        setDownloading(false);
        setInstallMessage("");
        setInstallError(
          "No se pudo obtener el enlace temporal del paquete de actualización.",
        );
        return;
      }

      setInstallMessage(
        platform === "windows"
          ? "Descargando instalador de Windows…"
          : "Descargando actualización de Android…",
      );

      const result = await window.runtime.installUpdate(
        signed.data.signedUrl,
        availableRelease.version,
      );
      if (!mounted.current) return;

      if ("error" in result) {
        setDownloading(false);
        setInstallMessage("");
        setInstallError(result.error);
        return;
      }

      setDownloading(false);
      if (result.status === "permission_required") {
        setAwaitingPermission(true);
        setInstallMessage(
          "Activa «Instalar apps desconocidas» para Hiro Music en Ajustes y vuelve a la app para completar la instalación.",
        );
      } else {
        setInstallMessage(
          platform === "windows"
            ? "Instalador iniciado. Cerrando Hiro Music para completar la actualización…"
            : "Instalador de Android abierto. Confirma la actualización en pantalla.",
        );
      }
    } catch {
      if (!mounted.current) return;
      setDownloading(false);
      setInstallMessage("");
      setInstallError(
        "Ocurrió un error al descargar la actualización. Inténtalo de nuevo.",
      );
    }
  }, [availableRelease, downloading, platform]);

  const dismissModal = useCallback(() => {
    if (downloading) {
      window.runtime.cancelUpdate();
      setDownloading(false);
    }
    setInstallMessage("");
    setInstallError("");
    setModalOpen(false);
  }, [downloading]);

  const checkManually = useCallback(async () => {
    await queryReleases(true);
  }, [queryReleases]);

  const openModal = useCallback(() => {
    if (availableRelease) {
      setInstallError("");
      setModalOpen(true);
    }
  }, [availableRelease]);

  return {
    currentVersion,
    availableRelease,
    modalOpen,
    checking,
    downloading,
    awaitingPermission,
    progress,
    statusMessage,
    installMessage,
    installError,
    checkManually,
    openModal,
    dismissModal,
    startUpdate,
    retryPendingInstall,
  };
}

export function UpdateCheckSection({
  updater,
  compact = false,
}: {
  updater: AppUpdaterState;
  compact?: boolean;
}) {
  return (
    <div className={compact ? "update-section compact" : "update-section"}>
      <div className="update-version-row">
        <span>Versión instalada</span>
        <strong className="version-pill">v{updater.currentVersion}</strong>
      </div>
      {updater.availableRelease && (
        <button
          type="button"
          className="pill accent"
          onClick={updater.openModal}
        >
          <Sparkles />
          Actualizar a v{updater.availableRelease.version}
        </button>
      )}
      <button
        type="button"
        className="pill"
        disabled={updater.checking || updater.downloading}
        onClick={() => void updater.checkManually()}
      >
        <RefreshCw className={updater.checking ? "spin" : undefined} />
        {updater.checking ? "Buscando…" : "Buscar actualizaciones"}
      </button>
      {updater.statusMessage && <p role="status">{updater.statusMessage}</p>}
    </div>
  );
}

export function UpdateModal({ updater }: { updater: AppUpdaterState }) {
  const release = updater.availableRelease;
  if (!updater.modalOpen || !release) return null;

  const pct = Math.max(0, Math.min(100, Math.round(updater.progress.percent)));
  const sizeDetail =
    updater.progress.totalBytes > 0
      ? `${formatMegabytes(updater.progress.downloadedBytes)} / ${formatMegabytes(updater.progress.totalBytes)}`
      : updater.progress.downloadedBytes > 0
        ? formatMegabytes(updater.progress.downloadedBytes)
        : "";

  return (
    <Modal title="Actualización disponible" close={updater.dismissModal}>
      <div className="update-modal">
        <div className="update-header-card">
          <span className="update-badge">
            <Sparkles />
            Hiro Music v{release.version}
          </span>
          <small>
            Instalada: v{updater.currentVersion} → Nueva: v{release.version}
          </small>
        </div>

        <div className="update-notes">
          <h3>Novedades de esta versión</h3>
          <p>
            {release.notes ||
              "Incluye mejoras de rendimiento, estabilidad y reproducción."}
          </p>
        </div>

        {(updater.downloading || pct === 100) && (
          <div className="update-progress-wrap">
            <div className="update-progress-meta">
              <span>{pct}%</span>
              {sizeDetail && <span>{sizeDetail}</span>}
            </div>
            <div
              className="update-progress-bar"
              role="progressbar"
              aria-label="Progreso de descarga de actualización"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct}
            >
              <div
                className="update-progress-fill"
                style={{ width: pct + "%" }}
              />
            </div>
          </div>
        )}

        {updater.installMessage && (
          <p role="status" className="update-status">
            {updater.installMessage}
          </p>
        )}
        {updater.installError && (
          <p role="alert" className="update-error">
            {updater.installError}
          </p>
        )}

        <div className="update-actions">
          {updater.awaitingPermission ? (
            <button
              type="button"
              className="pill accent"
              onClick={() => void updater.retryPendingInstall()}
            >
              <Download />
              Instalar actualización descargada
            </button>
          ) : (
            <button
              type="button"
              className="pill accent"
              disabled={updater.downloading}
              onClick={() => void updater.startUpdate()}
            >
              <Download />
              {updater.downloading
                ? `Descargando… ${pct}%`
                : "Actualizar ahora"}
            </button>
          )}
          <button type="button" className="pill" onClick={updater.dismissModal}>
            {updater.downloading ? "Cancelar" : "Más tarde"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
