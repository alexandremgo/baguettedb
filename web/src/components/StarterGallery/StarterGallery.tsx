/** Starter gallery: pick a curated starter to create a ready-to-use bdb, or start blank. Both open the same short form
 *  in a side panel, over the gallery. */

import { type SubmitEvent, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { Starter } from "../../api/starters";
import { Button } from "../Button";
import { Card } from "../Card";
import { Dialog, PanelBar } from "../Dialog";
import { Input } from "../Input";
import { Skeleton } from "../Skeleton";
import { useToast } from "../Toast";
import { useCreateBdb, useCreateBdbFromStarter } from "../../hooks/useBdbMutations";
import { useStarters } from "../../hooks/useStarters";
import styles from "./StarterGallery.module.css";

interface StarterGalleryProps {
  /** Heading above the gallery; the empty state and the new-bdb page set their own. */
  title?: string;
  /** Continuation of the intro line after the leading "Start blank, or " link. */
  subtitle?: string;
}

export function StarterGallery({
  title = "Create a bdb",
  subtitle = "pick a starter, which comes with its tables, formulas and a skill.",
}: StarterGalleryProps) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { data: starters = [], isLoading } = useStarters();
  const createBlank = useCreateBdb();
  const createFromStarter = useCreateBdbFromStarter();
  // What the open panel creates a bdb from: a starter, or "blank". Null when it is closed.
  const [source, setSource] = useState<Starter | "blank" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const pickedStarter = source === "blank" ? null : source;

  // A blank bdb starts with its name to type. An input's own autoFocus runs before the panel is open, too early.
  useEffect(() => {
    if (source === "blank") formRef.current?.querySelector("input")?.focus();
  }, [source]);

  function openPanel(from: Starter | "blank") {
    setError(null);
    setSource(from);
  }

  async function handleCreate(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!source) return;
    setError(null);

    const form = new FormData(e.currentTarget);
    const details = { name: form.get("name") as string, description: form.get("description") as string };
    try {
      const bdb = pickedStarter
        ? await createFromStarter.mutateAsync({ starter_key: pickedStarter.key, ...details })
        : await createBlank.mutateAsync(details);
      toast("bdb created!", "success");
      navigate(`/bdbs/${bdb.id}`, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create the bdb");
    }
  }

  if (isLoading) {
    return (
      <div className={styles.container}>
        <h1 className={styles.title}>{title}</h1>
        <div className={styles.grid}>
          {Array.from({ length: 3 }, (_, i) => (
            <div key={i} className={styles.skeletonCard}>
              <Skeleton className={styles.skeletonTitle} />
              <Skeleton className={styles.skeletonLine} />
              <Skeleton className={styles.skeletonLineShort} />
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className={styles.container}>
      <h1 className={styles.title}>{title}</h1>
      <p className={styles.subtitle}>
        <button type="button" className={styles.blankLink} onClick={() => openPanel("blank")}>
          Start blank
        </button>
        , or {subtitle}
      </p>

      <div className={styles.grid}>
        {starters.map((starter) => (
          <button
            key={starter.key}
            type="button"
            className={styles.cardButton}
            onClick={() => openPanel(starter)}
          >
            <Card className={styles.card}>
              <div className={styles.cardBody}>
                <div className={styles.cardHeader}>
                  {starter.icon && <span className={styles.cardIcon}>{starter.icon}</span>}
                  <span className={styles.cardName}>{starter.name}</span>
                </div>
                <p className={styles.cardDesc}>{starter.description}</p>
                <p className={styles.cardMeta}>
                  {starter.formulas.length} formula{starter.formulas.length !== 1 ? "s" : ""} ·{" "}
                  {starter.skills.length} skill{starter.skills.length !== 1 ? "s" : ""}
                </p>
                {(() => {
                  // The chips preview the starter's visible views — the tabs a fresh bdb opens on —
                  // not the attached actions and hidden plumbing riding along in the manifest.
                  const views = starter.formulas.filter((f) => !f.attached && !f.hidden);
                  if (views.length === 0) return null;
                  return (
                    <div className={styles.cardPreview}>
                      {views.slice(0, 3).map((f) => (
                        <span key={f.name} className={styles.previewChip} title={f.description}>
                          {f.label || f.name}
                        </span>
                      ))}
                      {views.length > 3 && (
                        <span className={styles.previewMore}>+{views.length - 3} more</span>
                      )}
                    </div>
                  );
                })()}
              </div>
            </Card>
          </button>
        ))}
      </div>

      <Dialog
        open={source !== null}
        onClose={() => setSource(null)}
        title={pickedStarter ? `Create from ${pickedStarter.name}` : source ? "Create a blank bdb" : undefined}
        side
      >
        {source && (
          <PanelBar>
            <Button size="sm" variant="secondary" type="button" onClick={() => setSource(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              type="submit"
              form="create-bdb"
              loading={createBlank.isPending || createFromStarter.isPending}
            >
              Create
            </Button>
          </PanelBar>
        )}
        {source && (
          <form ref={formRef} id="create-bdb" onSubmit={handleCreate} className={styles.dialogForm}>
            <Input
              label="Name"
              name="name"
              required
              defaultValue={pickedStarter?.name}
              placeholder="My bdb"
            />
            <Input
              label="Description"
              name="description"
              placeholder={pickedStarter?.description ?? "What is this bdb for?"}
              hint="Helps you and your AI assistants pick the right bdb later."
            />
            {error && <p className={styles.error}>{error}</p>}
          </form>
        )}
      </Dialog>
    </div>
  );
}
