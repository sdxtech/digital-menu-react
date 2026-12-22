import { useEffect, useState } from "react";
import ActionButton from "./ActionButton";
import { apiFetch } from "../lib/api";
import { useAuth } from "../lib/auth";
import type { ProfileMaster } from "../lib/raw-material-nutrition";

export default function ProfileMasterList({
  kind,
}: {
  kind: "nutrition" | "allergen";
}) {
  const { accessToken } = useAuth();
  const [items, setItems] = useState<ProfileMaster[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("");
  const [editing, setEditing] = useState<ProfileMaster | null>(null);
  const [editName, setEditName] = useState("");
  const [editUnit, setEditUnit] = useState("");
  const [deleting, setDeleting] = useState<ProfileMaster | null>(null);
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    apiFetch<ProfileMaster[]>(
      `/profile-masters/${kind}`,
      undefined,
      accessToken ?? undefined,
    )
      .then((data) => {
        if (!cancelled) {
          setItems(data);
          setError("");
        }
      })
      .catch((e: Error) => {
        if (!cancelled) setError(e.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [kind, accessToken]);
  async function update(
    item: ProfileMaster,
    patch: { name?: string; isActive?: boolean; unit?: string },
  ) {
    setBusy(true);
    try {
      const next = await apiFetch<ProfileMaster>(
        `/profile-masters/${kind}/${item._id}`,
        { method: "PATCH", body: JSON.stringify(patch) },
        accessToken ?? undefined,
      );
      setItems((prev) =>
        prev.map((value) => (value._id === next._id ? next : value)),
      );
      setError("");
      setEditing(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="rounded-md border border-border bg-surface shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
        <h2 className="text-lg font-semibold">
          List of {kind === "nutrition" ? "Nutrition" : "Allergen"}
        </h2>
      </div>
      <form
        className="flex flex-wrap items-center gap-3 border-b border-border px-5 py-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            const item = await apiFetch<ProfileMaster>(
              `/profile-masters/${kind}`,
              { method: "POST", body: JSON.stringify({ name, unit }) },
              accessToken ?? undefined,
            );
            setItems((prev) => [...prev, item]);
            setName("");
            setUnit("");
            setError("");
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <input
          required
          aria-label="Name"
          placeholder={
            kind === "nutrition" ? "Nutrition name" : "Allergen name"
          }
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="h-10 rounded-xl border border-border bg-white px-3 py-2 text-sm text-primary shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
        />
        {kind === "nutrition" && (
          <input
            aria-label="Unit"
            placeholder="Unit"
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
            className="h-10 rounded-xl border border-border bg-white px-3 py-2 text-sm text-primary shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
          />
        )}
        <button
          disabled={busy || loading}
          className="inline-flex h-10 items-center justify-center gap-2 rounded-md border border-primary bg-primary px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
        >
          <i className="bi bi-plus-lg text-base" aria-hidden="true" />
          Add
        </button>
      </form>
      {error && (
        <p role="alert" className="px-5 py-3 text-xs font-medium text-red-600">
          {error}
        </p>
      )}
      {!loading && !items.length && (
        <p className="px-5 py-10 text-center text-sm text-muted">
          No items recorded.
        </p>
      )}
      <div className="max-w-full overflow-x-auto">
        <table className="dm-table min-w-full text-sm">
          <thead className="bg-background">
            <tr className="text-left text-xs uppercase tracking-[0.18em] text-muted">
              <th className="w-16 px-5 py-4 font-semibold">No</th>
              <th className="px-5 py-4 font-semibold">
                {kind === "nutrition" ? "Nutrition Name" : "Allergen Name"}
              </th>
              {kind === "nutrition" && (
                <th className="px-5 py-4 font-semibold">Unit</th>
              )}
              <th className="px-5 py-4 font-semibold">Status</th>
              <th className="px-5 py-4 font-semibold">Action</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td
                  colSpan={kind === "nutrition" ? 5 : 4}
                  className="px-5 py-4"
                >
                  Loading…
                </td>
              </tr>
            ) : (
              items.map((item, i) => (
                <tr key={item._id} className="border-t border-border">
                  <td className="px-5 py-4">{i + 1}</td>
                  <td className="px-5 py-4">{item.name}</td>
                  {kind === "nutrition" && (
                    <td className="px-5 py-4">{item.unit || "—"}</td>
                  )}
                  <td className="px-5 py-4">
                    <span
                      className={`inline-flex rounded-full px-2 py-1 text-xs font-semibold ${item.isActive ? "bg-green-100 text-green-800" : "bg-gray-100 text-gray-700"}`}
                    >
                      {item.isActive ? "Active" : "Inactive"}
                    </span>
                  </td>
                  <td className="px-5 py-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        disabled={busy}
                        className="rounded-md border border-border bg-background p-2 text-muted transition hover:bg-primary-soft hover:text-primary disabled:cursor-not-allowed disabled:opacity-60"
                        aria-label={`Edit ${item.name}`}
                        title="Edit"
                        onClick={() => {
                          setEditing(item);
                          setEditName(item.name);
                          setEditUnit(item.unit);
                          setError("");
                        }}
                      >
                        <i
                          className="bi bi-pencil-square text-base"
                          aria-hidden="true"
                        />
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        role="switch"
                        aria-checked={item.isActive}
                        aria-label={`${item.name} status`}
                        title={item.isActive ? "Disable" : "Enable"}
                        onClick={() =>
                          void update(item, { isActive: !item.isActive })
                        }
                        className="rounded-md border border-primary/40 bg-background p-2 text-primary transition hover:bg-primary-soft disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        <i
                          className={`bi ${item.isActive ? "bi-toggle-on" : "bi-toggle-off"} text-base`}
                          aria-hidden="true"
                        />
                      </button>
                      <button
                        disabled={busy}
                        className="rounded-md border border-danger bg-background p-2 text-danger transition hover:bg-danger/10 disabled:cursor-not-allowed disabled:opacity-60"
                        aria-label={`Delete ${item.name}`}
                        title="Delete"
                        onClick={() => {
                          setDeleting(item);
                          setError("");
                        }}
                      >
                        <i
                          className="bi bi-trash text-base"
                          aria-hidden="true"
                        />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {(editing || deleting) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="master-action-title"
            className="w-full max-w-md rounded-xl border border-border bg-surface p-5 shadow-xl"
          >
            <h3 id="master-action-title" className="mb-4 text-lg font-semibold">
              {editing ? "Edit" : "Delete"}{" "}
              {kind === "nutrition" ? "nutrition" : "allergen"}
            </h3>
            {editing ? (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void update(editing, { name: editName, unit: editUnit });
                }}
              >
                <label className="mb-3 block text-sm">
                  Name
                  <input
                    autoFocus
                    required
                    value={editName}
                    disabled={busy}
                    onChange={(e) => setEditName(e.target.value)}
                    className="mt-1 w-full rounded-md border border-border p-2"
                  />
                </label>
                {kind === "nutrition" && (
                  <label className="mb-3 block text-sm">
                    Unit
                    <input
                      value={editUnit}
                      disabled={busy}
                      onChange={(e) => setEditUnit(e.target.value)}
                      className="mt-1 w-full rounded-md border border-border p-2"
                    />
                  </label>
                )}
                {error && (
                  <p role="alert" className="mb-3 text-red-600">
                    {error}
                  </p>
                )}
                <div className="flex justify-end gap-2">
                  <ActionButton
                    action="cancel"
                    size="sm"
                    disabled={busy}
                    onClick={() => setEditing(null)}
                  />
                  <ActionButton
                    action="save"
                    size="sm"
                    type="submit"
                    disabled={busy}
                    aria-label={busy ? "Saving..." : "Save"}
                  />
                </div>
              </form>
            ) : (
              <>
                <p className="mb-4">
                  Delete {deleting?.name}? Existing ingredient records will keep
                  their saved values.
                </p>
                {error && (
                  <p role="alert" className="mb-3 text-red-600">
                    {error}
                  </p>
                )}
                <div className="flex justify-end gap-2">
                  <ActionButton
                    action="cancel"
                    size="sm"
                    disabled={busy}
                    onClick={() => setDeleting(null)}
                  />
                  <button
                    disabled={busy}
                    className="inline-flex items-center justify-center gap-2 rounded-md border border-danger bg-danger px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-danger/90 disabled:cursor-not-allowed disabled:opacity-60"
                    onClick={async () => {
                      if (!deleting) return;
                      setBusy(true);
                      try {
                        await apiFetch(
                          `/profile-masters/${kind}/${deleting._id}`,
                          { method: "DELETE" },
                          accessToken ?? undefined,
                        );
                        setItems((prev) =>
                          prev.filter((item) => item._id !== deleting._id),
                        );
                        setDeleting(null);
                        setError("");
                      } catch (err) {
                        setError((err as Error).message);
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    {busy ? "Deleting…" : "Delete"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
