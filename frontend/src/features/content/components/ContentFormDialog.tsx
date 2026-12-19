import { useState, type FormEvent } from "react";
import { Alert } from "@/components/common/Alert";
import { SelectField } from "@/components/forms/SelectField";
import { TextField } from "@/components/forms/TextField";
import { TextAreaField } from "@/components/forms/TextAreaField";
import { CheckboxField } from "@/components/forms/CheckboxField";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { CONTENT_LIMITS, CONTENT_TYPE_META, CONTENT_TYPES, type ContentType } from "@/constants/content.constants";
import type { Folder } from "@/features/folders/types/folder.types";
import { errorMessage } from "@/utils/errorMessage";
import { fieldErrors, type FieldErrors } from "@/utils/fieldErrors";
import type { ContentInput, ContentItem } from "../types/content.types";
import { contentFormSchema } from "../validation/content.validation";

const TYPE_OPTIONS = CONTENT_TYPES.map((type) => ({ value: type, label: CONTENT_TYPE_META[type].label }));

/** Create a new item, or edit `item` when provided. */
export function ContentFormDialog({
  item,
  folders,
  defaultFolderId = null,
  onSubmit,
  onClose,
}: {
  item?: ContentItem;
  folders: Folder[];
  defaultFolderId?: string | null;
  onSubmit: (input: ContentInput & { sourceText?: string; indexNow?: boolean }) => Promise<void>;
  onClose: () => void;
}) {
  const [values, setValues] = useState({
    title: item?.title ?? "",
    description: "",
    link: item?.link ?? "",
    type: (item?.type ?? "article") as ContentType,
    customType: "",
    tags: item?.tags.join(", ") ?? "",
    folderId: item ? item.folderId : defaultFolderId,
    sourceText: "",
    indexNow: false,
  });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [serverError, setServerError] = useState("");
  const [busy, setBusy] = useState(false);

  const isOtherSelected = values.type === "other";

  async function submit(event: FormEvent) {
    event.preventDefault();
    setServerError("");
    const parsed = contentFormSchema.safeParse(values);
    if (!parsed.success) return setErrors(fieldErrors(parsed.error));
    setErrors({});
    setBusy(true);
    try {
      const finalType = isOtherSelected && values.customType.trim() ? values.customType.trim() : parsed.data.type;
      const submitData = {
        ...parsed.data,
        type: finalType as ContentType,
        sourceText: values.sourceText || undefined,
        indexNow: values.indexNow,
      };
      await onSubmit(submitData);
      onClose();
    } catch (e) {
      setServerError(errorMessage(e, "Couldn't save this item."));
      setBusy(false);
    }
  }

  return (
    <Modal
      title={item ? "Edit item" : "Add to your space"}
      eyebrow={item ? undefined : "Capture an idea"}
      onClose={onClose}
    >
      <form className="stack" onSubmit={submit} noValidate>
        <TextField
          label="Title"
          value={values.title}
          maxLength={CONTENT_LIMITS.titleMaxLength}
          placeholder="What would you like to remember?"
          onChange={(e) => setValues({ ...values, title: e.target.value })}
          error={errors.title}
          autoFocus
        />
        <TextAreaField
          label="Description (optional)"
          value={values.description}
          maxLength={1000}
          placeholder="Add a note about why you're saving this, key points, or anything else..."
          onChange={(e) => setValues({ ...values, description: e.target.value })}
          hint="Optional: your personal notes about this item"
        />
        <TextField
          label="Link"
          type="url"
          inputMode="url"
          value={values.link}
          placeholder="https://…"
          onChange={(e) => setValues({ ...values, link: e.target.value })}
          error={errors.link}
          hint={item?.ai ? "Changing the link removes its AI index." : undefined}
        />
        <div className="form-row">
          <SelectField
            label="Type"
            value={values.type}
            options={TYPE_OPTIONS}
            onChange={(e) => setValues({ ...values, type: e.target.value as ContentType })}
          />
          <SelectField
            label="Folder"
            value={values.folderId ?? ""}
            options={[{ value: "", label: "No folder" }, ...folders.map((f) => ({ value: f.id, label: f.name }))]}
            onChange={(e) => setValues({ ...values, folderId: e.target.value || null })}
          />
        </div>
        {isOtherSelected && (
          <TextField
            label="Custom Type"
            value={values.customType}
            maxLength={30}
            placeholder="e.g., recipes, travel-plans, code-snippets"
            onChange={(e) => setValues({ ...values, customType: e.target.value })}
            error={errors.customType}
            hint="Enter your own category"
          />
        )}
        <TextField
          label="Tags"
          optional
          value={values.tags}
          placeholder="design, reading, ideas"
          hint="Separate tags with commas (e.g., work, research, ai)"
          onChange={(e) => setValues({ ...values, tags: e.target.value })}
          error={errors.tags}
        />
        <TextAreaField
          label="Source Text for Indexing (optional)"
          value={values.sourceText}
          maxLength={24000}
          placeholder="Paste key excerpts, summary, or the full text you want indexed..."
          onChange={(e) => setValues({ ...values, sourceText: e.target.value })}
          hint={
            <>
              <strong>Why add this?</strong> The AI assistant can only answer questions about content it has indexed. 
              If you paste text here, it will be used directly for indexing (no need to fetch the page). 
              This is useful for paywalled articles, long pages, or when you only care about specific parts.
            </>
          }
        />
        <div className="stack">
          <CheckboxField
            checked={values.indexNow}
            onChange={(e) => setValues({ ...values, indexNow: e.target.checked })}
          >
            Index now for AI Assistant
          </CheckboxField>
          <p className="field-hint" style={{ fontSize: "var(--text-sm)", color: "var(--fg-muted)", margin: 0 }}>
            {values.sourceText
              ? "Uses your pasted text above for instant indexing."
              : "Will fetch and index the linked page. Works best for public articles; e-commerce/social pages may be blocked."}
          </p>
        </div>
        {serverError && <Alert>{serverError}</Alert>}
        <div className="dialog__actions">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={busy}>
            {item ? "Save changes" : "Save to space"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
