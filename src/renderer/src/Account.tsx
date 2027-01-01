import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase, profileFields, type Profile, picture } from "./supabase";
import logo from "../../assets/hiro-logo-full.jpeg";
import { Modal } from "./PlaylistDialog";
import { UpdateCheckSection, type AppUpdaterState } from "./Updater";

function Login() {
  const [signup, setSignup] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const email = useRef<HTMLInputElement>(null);
  async function resend() {
    const field = email.current;
    if (!field?.reportValidity()) return;
    setBusy(true);
    setMessage("");
    try {
      const { error } = await supabase.auth.resend({
        type: "signup",
        email: field.value.trim(),
        options: { emailRedirectTo: "hiromusic://auth/confirmed" },
      });
      setMessage(
        error
          ? "No se pudo reenviar el correo. Espera un minuto y vuelve a intentarlo."
          : "Revisa el correo más reciente. Después de abrir el enlace, vuelve aquí e inicia sesión.",
      );
    } catch {
      setMessage("No se pudo conectar con Supabase.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="account-card panel"
      onSubmit={async (e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const credentials = {
          email: String(data.get("email")).trim(),
          password: String(data.get("password")),
        };
        setBusy(true);
        setMessage("");
        try {
          const { data: auth, error } = signup
            ? await supabase.auth.signUp({
                ...credentials,
                options: { emailRedirectTo: "hiromusic://auth/confirmed" },
              })
            : await supabase.auth.signInWithPassword(credentials);
          if (error)
            setMessage(
              signup
                ? "No se pudo crear la cuenta. Revisa el correo y la contraseña."
                : "No se pudo iniciar sesión. Comprueba tus datos y confirma tu correo.",
            );
          else if (!auth.session)
            setMessage(
              "Revisa tu correo para confirmar la cuenta y luego inicia sesión.",
            );
        } catch {
          setMessage("No se pudo conectar con Supabase.");
        } finally {
          setBusy(false);
        }
      }}
    >
      <img className="full-logo" src={logo} alt="Hiro Music" />
      <div className="chips">
        {["Iniciar sesión", "Crear cuenta"].map((name, i) => (
          <button
            key={name}
            type="button"
            className="pill"
            aria-pressed={signup === !!i}
            onClick={() => {
              setSignup(!!i);
              setMessage("");
            }}
          >
            {name}
          </button>
        ))}
      </div>
      <label>
        Correo electrónico
        <input
          className="field"
          ref={email}
          name="email"
          type="email"
          required
          autoComplete="email"
        />
      </label>
      <label>
        Contraseña
        <input
          className="field"
          name="password"
          type="password"
          required
          minLength={signup ? 6 : 1}
          autoComplete={signup ? "new-password" : "current-password"}
        />
      </label>
      <button className="pill accent" disabled={busy}>
        {busy ? "Procesando…" : signup ? "Crear cuenta" : "Iniciar sesión"}
      </button>
      <button
        type="button"
        className="pill"
        disabled={busy}
        onClick={() => void resend()}
      >
        Reenviar confirmación
      </button>
      {message && <p role="status">{message}</p>}
    </form>
  );
}
function isExplicitAuthFailure(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const record = err as Record<string, unknown>;
  const status = typeof record.status === "number" ? record.status : 0;
  if (status === 401 || status === 403) return true;
  const code = typeof record.code === "string" ? record.code : "";
  return code === "PGRST301" || code === "PGRST302" || code === "42501";
}

export function Account({
  children,
}: {
  children: (profile: Profile, refresh: () => void) => ReactNode;
}) {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const active = useRef<string | undefined>(undefined);
  const verified = useRef<{ id: string; token: string } | null>(null);
  useEffect(() => {
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, next) => {
      if (next?.user.id !== active.current) {
        active.current = next?.user.id;
        verified.current = null;
        setProfile(null);
        setError("");
        void window.runtime.lockAccess();
      }
      setSession(next);
    });
    return () => subscription.unsubscribe();
  }, []);
  useEffect(() => {
    if (!session) return;
    let live = true;
    let request = 0;
    const id = session.user.id;
    const block = (reason: string) => {
      verified.current = null;
      setProfile(null);
      setError(reason);
      void window.runtime.lockAccess();
    };
    const check = async () => {
      const token = ++request;
      const alreadyVerified = verified.current?.id === id;
      try {
        const { data, error: queryError } = await supabase
          .from("profiles")
          .select(profileFields)
          .eq("id", id)
          .maybeSingle<Profile>();
        if (!live || token !== request) return;
        if (queryError) {
          if (alreadyVerified && !isExplicitAuthFailure(queryError)) {
            return;
          }
          if (alreadyVerified) {
            const { data: refreshed } = await supabase.auth
              .getSession()
              .catch(() => ({ data: { session: null } }));
            if (!live || token !== request) return;
            if (
              refreshed.session &&
              refreshed.session.access_token !== session.access_token
            ) {
              setSession(refreshed.session);
              return;
            }
          }
          block("No se pudo verificar tu perfil. Vuelve a intentarlo.");
          return;
        }
        if (!data) {
          block("No se pudo verificar tu perfil. Vuelve a intentarlo.");
          return;
        }
        if (data.status === "approved") {
          const needsRuntimeVerify =
            !alreadyVerified ||
            verified.current?.token !== session.access_token;
          if (needsRuntimeVerify) {
            const allowed = await window.runtime.verifyAccess(
              session.access_token,
              id,
            );
            if (!live || token !== request) return;
            if (!allowed) {
              block("No se pudo confirmar el acceso. Verifica tu sesión.");
              return;
            }
            verified.current = { id, token: session.access_token };
          }
        } else {
          verified.current = null;
          void window.runtime.lockAccess();
        }
        setError("");
        setProfile(data);
      } catch {
        if (live && token === request && !alreadyVerified)
          block("No se pudo verificar tu acceso. Comprueba tu conexión.");
      }
    };
    void check();
    const channel = supabase
      .channel("account:" + id)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "profiles",
          filter: "id=eq." + id,
        },
        (payload) => {
          if (!live) return;
          if (payload.new.status !== "approved") {
            request++;
            verified.current = null;
            void window.runtime.lockAccess();
            setProfile(payload.new as Profile);
            setError("");
          } else void check();
        },
      )
      .subscribe();
    const onOnline = () => {
      if (live) void check();
    };
    window.addEventListener("online", onOnline);
    const timer = setInterval(() => void check(), 30000);
    return () => {
      live = false;
      window.removeEventListener("online", onOnline);
      clearInterval(timer);
      void supabase.removeChannel(channel);
    };
  }, [session, refresh]);
  if (session === null)
    return (
      <main className="account-screen">
        <Login />
      </main>
    );
  if (
    session &&
    profile?.id === session.user.id &&
    profile.status === "approved"
  )
    return children(profile, () => setRefresh((n) => n + 1));
  const revoked = profile?.status === "revoked";
  return (
    <main className="account-screen">
      <div className="account-card panel">
        <img className="full-logo" alt="Hiro Music" src={logo} />
        <h2>
          {revoked
            ? "Acceso revocado"
            : profile?.status === "pending"
              ? "Aprobación pendiente"
              : error
                ? "Acceso sin verificar"
                : "Verificando acceso…"}
        </h2>
        <p>
          {revoked
            ? "El administrador revocó tu acceso."
            : profile?.status === "pending"
              ? "Tu cuenta está esperando la aprobación del administrador."
              : error}
        </p>
        {session && (
          <>
            {!revoked && (
              <button
                className="pill accent"
                onClick={() => setRefresh((n) => n + 1)}
              >
                Verificar estado
              </button>
            )}
            <button
              className="pill"
              onClick={() => void supabase.auth.signOut({ scope: "local" })}
            >
              Cerrar sesión
            </button>
          </>
        )}
      </div>
    </main>
  );
}
export function ProfileEditor({
  profile,
  close,
  refresh,
  updater,
}: {
  profile: Profile;
  close: () => void;
  refresh: () => void;
  updater?: AppUpdaterState;
}) {
  const [message, setMessage] = useState("");
  const [avatar, setAvatar] = useState(profile.avatar_url ?? "");
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="Mi perfil" close={close}>
      <form
        className="manage-stack"
        onSubmit={async (e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          const name = String(data.get("name")).trim();
          const password = String(data.get("password"));
          if (avatar && !picture(avatar)) {
            setMessage("Usa una URL HTTPS o una foto local.");
            return;
          }
          setBusy(true);
          try {
            const result = await supabase
              .from("profiles")
              .update({ display_name: name, avatar_url: avatar || null })
              .eq("id", profile.id)
              .select("id")
              .single();
            if (result.error) throw result.error;
            refresh();
            if (password) {
              const { error } = await supabase.auth.updateUser({ password });
              if (error) {
                setMessage(
                  "Perfil guardado. No se pudo cambiar la contraseña.",
                );
                return;
              }
            }
            setMessage("Perfil guardado.");
          } catch {
            setMessage("No se pudo actualizar el perfil.");
          } finally {
            setBusy(false);
          }
        }}
      >
        <p>{profile.email}</p>
        {picture(avatar) && (
          <img
            className="profile-photo"
            src={picture(avatar)}
            alt="Avatar"
            referrerPolicy="no-referrer"
          />
        )}
        <label>
          Nombre
          <input
            name="name"
            className="field"
            defaultValue={profile.display_name ?? ""}
            required
            maxLength={80}
          />
        </label>
        <label>
          URL del avatar
          <input
            className="field"
            value={avatar.startsWith("data:") ? "" : avatar}
            onChange={(e) => setAvatar(e.target.value.trim())}
            placeholder="https://…"
          />
        </label>
        <label className="pill">
          Elegir foto
          <input
            className="sr-only"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              try {
                if (file.size > 10000000) throw Error();
                const image = await createImageBitmap(file);
                const canvas = document.createElement("canvas");
                canvas.width = canvas.height = 160;
                const side = Math.min(image.width, image.height);
                canvas
                  .getContext("2d")!
                  .drawImage(
                    image,
                    (image.width - side) / 2,
                    (image.height - side) / 2,
                    side,
                    side,
                    0,
                    0,
                    160,
                    160,
                  );
                image.close();
                setAvatar(canvas.toDataURL("image/jpeg", 0.8));
              } catch {
                setMessage("Elige una imagen de hasta 10 MB.");
              }
            }}
          />
        </label>
        <label>
          Nueva contraseña
          <input
            name="password"
            type="password"
            className="field"
            autoComplete="new-password"
            minLength={6}
            placeholder="Opcional"
          />
        </label>
        <button disabled={busy} className="pill accent">
          Guardar cambios
        </button>
        {updater && <UpdateCheckSection updater={updater} />}
        <button
          type="button"
          className="pill"
          onClick={() => void supabase.auth.signOut({ scope: "local" })}
        >
          Cerrar sesión
        </button>
        {message && <p role="status">{message}</p>}
      </form>
    </Modal>
  );
}
