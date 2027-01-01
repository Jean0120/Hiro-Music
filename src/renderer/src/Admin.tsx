import { useState, useEffect } from "react";
import { supabase, profileFields, type Profile } from "./supabase";
const filters = {
  pending: "Pendientes",
  approved: "Aprobados",
  revoked: "Bloqueados",
  all: "Todos",
};
export function Admin({ user }: { user: Profile }) {
  const [filter, setFilter] = useState<keyof typeof filters>("pending");
  const [rows, setRows] = useState<Profile[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let alive = true;
    async function load() {
      const profiles: Profile[] = [];
      for (let i = 0; alive; i += 500) {
        const { data, error } = await supabase
          .from("profiles")
          .select(profileFields)
          .order("created_at", { ascending: false })
          .order("id")
          .range(i, i + 499);
        if (!alive) return;
        if (error) {
          setMessage("No se pudieron consultar los perfiles.");
          return;
        }
        profiles.push(...data);
        if (data.length < 500) break;
      }
      if (alive) setRows(profiles);
    }
    void load();
    const channel = supabase
      .channel("admin:profiles")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "profiles" },
        () => setRevision((v) => v + 1),
      )
      .subscribe();
    return () => {
      alive = false;
      void supabase.removeChannel(channel);
    };
  }, [revision]);
  async function update(profile: Profile) {
    if (user.role !== "admin" || profile.id === user.id || busy) return;
    setBusy(profile.id);
    setMessage("");
    try {
      const status = profile.status === "approved" ? "revoked" : "approved";
      const { error } = await supabase
        .from("profiles")
        .update({ status })
        .eq("id", profile.id)
        .eq("status", profile.status)
        .select("id")
        .single();
      if (error) throw error;
      setRevision((v) => v + 1);
    } catch {
      setMessage(
        "No se pudo cambiar el acceso. Comprueba los permisos de administración.",
      );
    } finally {
      setBusy(undefined);
    }
  }
  const visible = rows.filter(
    (row) => filter === "all" || row.status === filter,
  );
  return (
    <div className="home-scroll admin">
      <h2>Administración</h2>
      <div className="chips">
        {Object.entries(filters).map(([key, label]) => (
          <button
            className="pill"
            key={key}
            aria-pressed={key === filter}
            onClick={() => setFilter(key as keyof typeof filters)}
          >
            {label}
          </button>
        ))}
      </div>
      {message && <p role="alert">{message}</p>}
      {!visible.length && <p>No hay usuarios en esta sección.</p>}
      {visible.map((row) => (
        <div className="admin-row" key={row.id}>
          <div>
            <strong>{row.display_name || "Sin nombre"}</strong>
            <p>{row.email}</p>
            <small>
              {new Date(row.created_at).toLocaleDateString("es")} ·{" "}
              {(
                {
                  pending: "Pendiente",
                  approved: "Aprobado",
                  revoked: "Bloqueado",
                } as Record<string, string>
              )[row.status] ?? row.status}
            </small>
          </div>
          {row.id === user.id ? (
            <span>Tu cuenta</span>
          ) : (
            <button
              className="pill"
              disabled={!!busy}
              onClick={() => void update(row)}
            >
              {row.status === "approved" ? "Bloquear" : "Aprobar acceso"}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
