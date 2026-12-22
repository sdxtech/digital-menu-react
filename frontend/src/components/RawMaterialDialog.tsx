import { useEffect, useRef, useState, type FormEvent } from "react";
import { type ProfileMaster } from "../lib/raw-material-nutrition";
import { apiFetch } from "../lib/api";
import { useAuth } from "../lib/auth";
import { formatUnitLabel } from "../lib/unit-of-measures";

type NutrientRow = { name: string; quantity: string; unit: string };

export type RawMaterialForm = {
  productCode: string;
  name: string;
  unitOfMeasures: string;
  category: string;
  nutrients: NutrientRow[];
  allergens: string[];
};

type Props = {
  mode: "details" | "edit" | "create";
  form: RawMaterialForm;
  onChange: (form: RawMaterialForm) => void;
  units: string[];
  unitsLoading: boolean;
  unitsError: string;
  retryUnits: () => void;
  error: string;
  onClose: () => void;
  onSave: () => Promise<void>;
};

const inputClass =
  "w-full min-w-0 rounded-md border border-border bg-white px-2 py-1.5 text-sm";
const buttonClass =
  "rounded-md border border-border px-3 py-1.5 text-sm font-semibold text-primary";
const sectionHeader =
  "bg-primary text-left text-xs font-semibold uppercase text-white";

export default function RawMaterialDialog({
  mode,
  form,
  onChange,
  units,
  unitsLoading,
  unitsError,
  retryUnits,
  error,
  onClose,
  onSave,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [saving, setSaving] = useState(false);
  const { accessToken } = useAuth();
  const [masters, setMasters] = useState<{
    nutrition: ProfileMaster[];
    allergen: ProfileMaster[];
  }>({ nutrition: [], allergen: [] });
  const [masterError, setMasterError] = useState("");
  useEffect(() => {
    let cancelled = false;
    Promise.all(
      ["nutrition", "allergen"].map((kind) =>
        apiFetch<ProfileMaster[]>(
          `/profile-masters/${kind}`,
          undefined,
          accessToken ?? undefined,
        ),
      ),
    )
      .then(([nutrition, allergen]) => {
        if (!cancelled) setMasters({ nutrition, allergen });
      })
      .catch((error: Error) => {
        if (!cancelled) setMasterError(error.message);
      });
    return () => {
      cancelled = true;
    };
  }, [accessToken]);
  const nutrientNames = [
    ...new Set([
      ...masters.nutrition
        .filter((item) => item.isActive)
        .map((item) => item.name),
      ...form.nutrients.map((row) => row.name),
    ]),
  ];
  const availableAllergens = masters.allergen.filter(
    (item) => item.isActive && !form.allergens.includes(item.name),
  );
  const readOnly = mode === "details";
  const available = nutrientNames.filter(
    (name) => !form.nutrients.some((row) => row.name === name),
  );
  const materialUnits = Array.from(
    new Set([form.unitOfMeasures, ...units].filter(Boolean)),
  );

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  function updateNutrient(index: number, patch: Partial<NutrientRow>) {
    if (patch.name)
      patch.unit =
        masters.nutrition.find((item) => item.name === patch.name)?.unit ?? "";
    onChange({
      ...form,
      nutrients: form.nutrients.map((row, i) =>
        i === index ? { ...row, ...patch } : row,
      ),
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving || readOnly) return;
    setSaving(true);
    try {
      await onSave();
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="material-dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) onClose();
      }}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[min(38rem,94vw)] overflow-y-auto rounded-xl border border-border bg-surface p-5 text-foreground shadow-xl backdrop:bg-black/40"
    >
      <header className="flex items-center justify-between gap-3">
        <h2 id="material-dialog-title" className="text-xl font-semibold">
          {readOnly
            ? "Raw material details"
            : mode === "edit"
              ? "Edit raw material data"
              : "Create raw material"}
        </h2>
        <button
          type="button"
          disabled={saving}
          aria-label="Close"
          className={buttonClass}
          onClick={onClose}
        >
          ×
        </button>
      </header>
      <form onSubmit={submit}>
        <fieldset disabled={saving} className="mt-4 min-w-0 space-y-5">
          <div className="grid gap-3 sm:grid-cols-2">
            {(
              ["productCode", "name", "unitOfMeasures", "category"] as const
            ).map((field) => (
              <label key={field} className="grid gap-1 text-sm font-medium">
                {
                  {
                    productCode: "Product code",
                    name: "Name",
                    unitOfMeasures: "UOM",
                    category: "Type / Category",
                  }[field]
                }
                {readOnly ? (
                  <span className="font-normal">
                    {(field === "unitOfMeasures"
                      ? formatUnitLabel(form[field])
                      : form[field]) || "—"}
                  </span>
                ) : field === "unitOfMeasures" ? (
                  <select
                    required
                    className={inputClass}
                    value={form[field]}
                    disabled={unitsLoading}
                    onChange={(e) =>
                      onChange({ ...form, [field]: e.target.value })
                    }
                  >
                    <option value="">
                      {unitsLoading ? "Loading UOM…" : "Select a unit"}
                    </option>
                    {materialUnits.map((unit) => (
                      <option key={unit} value={unit}>
                        {formatUnitLabel(unit)}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    className={inputClass}
                    value={form[field]}
                    required={field !== "category"}
                    onChange={(e) =>
                      onChange({ ...form, [field]: e.target.value })
                    }
                  />
                )}
              </label>
            ))}
          </div>
          {!readOnly && unitsError && (
            <p role="alert">
              {unitsError}{" "}
              <button type="button" className="underline" onClick={retryUnits}>
                Try again
              </button>
            </p>
          )}
          <section>
            {masterError && (
              <p role="alert" className="text-red-600">
                {masterError}
              </p>
            )}
            <h3 className="mb-2 font-semibold">Nutrition</h3>
            <div className="overflow-hidden rounded-md border border-border">
              <table className="w-full table-fixed text-sm">
                <thead className={sectionHeader}>
                  <tr>
                    <th className="w-[40%] p-2">Name</th>
                    <th className="p-2">Qty</th>
                    <th className="p-2">Unit</th>
                    {!readOnly && (
                      <th className="w-10">
                        <span className="sr-only">Remove</span>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {form.nutrients.map((row, i) => (
                    <tr key={row.name} className="border-t border-border">
                      <td className="p-1.5">
                        {readOnly ? (
                          row.name
                        ) : (
                          <select
                            aria-label={`Nutrient ${i + 1}`}
                            value={row.name}
                            className={inputClass}
                            onChange={(e) =>
                              updateNutrient(i, {
                                name: e.target.value as NutrientRow["name"],
                              })
                            }
                          >
                            {nutrientNames
                              .filter(
                                (name) =>
                                  name === row.name || available.includes(name),
                              )
                              .map((name) => (
                                <option key={name}>{name}</option>
                              ))}
                          </select>
                        )}
                      </td>
                      <td className="p-1.5">
                        {readOnly ? (
                          row.quantity
                        ) : (
                          <input
                            aria-label={`${row.name} quantity`}
                            type="number"
                            required
                            min="0"
                            step="any"
                            value={row.quantity}
                            className={inputClass}
                            onChange={(e) =>
                              updateNutrient(i, { quantity: e.target.value })
                            }
                          />
                        )}
                      </td>
                      <td className="p-1.5">
                        {readOnly ? (
                          row.unit || "—"
                        ) : (
                          <span>{row.unit || "—"}</span>
                        )}
                      </td>
                      {!readOnly && (
                        <td>
                          <button
                            type="button"
                            aria-label={`Remove ${row.name}`}
                            className={buttonClass}
                            onClick={() =>
                              onChange({
                                ...form,
                                nutrients: form.nutrients.filter(
                                  (_, index) => index !== i,
                                ),
                              })
                            }
                          >
                            ×
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                  {!form.nutrients.length && (
                    <tr>
                      <td colSpan={readOnly ? 3 : 4} className="p-3 text-muted">
                        No nutrients recorded.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
              {!readOnly && available.length > 0 && (
                <div className="border-t border-border p-2 text-center">
                  <button
                    type="button"
                    className={buttonClass}
                    onClick={() =>
                      onChange({
                        ...form,
                        nutrients: [
                          ...form.nutrients,
                          {
                            name: available[0],
                            quantity: "",
                            unit:
                              masters.nutrition.find(
                                (item) => item.name === available[0],
                              )?.unit ?? "",
                          },
                        ],
                      })
                    }
                  >
                    Add nutrient
                  </button>
                </div>
              )}
            </div>
          </section>
          <section className="overflow-hidden rounded-md border border-border">
            <h3 className={sectionHeader + " p-2"}>Allergens</h3>
            {form.allergens.map((value, i) => (
              <div
                key={i}
                className="flex items-center gap-2 border-t border-border p-2 text-sm"
              >
                {readOnly ? (
                  value
                ) : (
                  <>
                    <select
                      aria-label={`Allergen ${i + 1}`}
                      required
                      className={inputClass}
                      value={value}
                      onChange={(e) =>
                        onChange({
                          ...form,
                          allergens: form.allergens.map((v, index) =>
                            index === i ? e.target.value : v,
                          ),
                        })
                      }
                    >
                      <option value={value}>{value}</option>
                      {availableAllergens.map((item) => (
                        <option key={item._id} value={item.name}>
                          {item.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      aria-label={`Remove allergen ${i + 1}`}
                      className={buttonClass}
                      onClick={() =>
                        onChange({
                          ...form,
                          allergens: form.allergens.filter(
                            (_, index) => index !== i,
                          ),
                        })
                      }
                    >
                      ×
                    </button>
                  </>
                )}
              </div>
            ))}
            {!form.allergens.length && (
              <p className="p-3 text-sm text-muted">No allergens recorded.</p>
            )}
            {!readOnly && (
              <div className="border-t border-border p-2 text-center">
                <button
                  type="button"
                  disabled={!availableAllergens.length}
                  className={buttonClass}
                  onClick={() =>
                    onChange({
                      ...form,
                      allergens: [
                        ...form.allergens,
                        availableAllergens[0].name,
                      ],
                    })
                  }
                >
                  Add allergen
                </button>
              </div>
            )}
          </section>
          {error && (
            <p role="alert" className="text-sm text-red-600">
              {error}
            </p>
          )}
          <footer className="flex justify-end gap-2">
            <button type="button" className={buttonClass} onClick={onClose}>
              {readOnly ? "Close" : "Cancel"}
            </button>
            {!readOnly && (
              <button
                className="rounded-md bg-primary px-5 py-2 text-sm font-semibold text-white"
                type="submit"
              >
                {saving ? "Saving…" : "Save"}
              </button>
            )}
          </footer>
        </fieldset>
      </form>
    </dialog>
  );
}
