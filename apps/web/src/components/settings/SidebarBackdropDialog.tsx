import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ImageIcon,
  PanelLeftIcon,
  RotateCcwIcon,
  SearchIcon,
  UploadIcon,
} from "lucide-react";
import { msg, T, useGT, useMessages, type Msg } from "gt-react";
import {
  type ChangeEvent,
  type ClipboardEvent,
  type CSSProperties,
  type DragEvent,
  type FormEvent,
  type PointerEvent,
  useRef,
  useState,
} from "react";

import { useEnvironmentIdentificationMode } from "../../hooks/useSettings";
import {
  extractImageFileFromTransfer,
  normalizeCustomSidebarBackdropUrl,
  prepareCustomSidebarBackdropFile,
  type CustomSidebarBackdropImageErrorCode,
} from "../../lib/customSidebarBackdropImage";
import { cn } from "../../lib/utils";
import {
  closeSidebarBackdropDialog,
  createDefaultCustomSidebarBackdrop,
  DEFAULT_SIDEBAR_BACKDROP_BLUR,
  DEFAULT_SIDEBAR_BACKDROP_OPACITY,
  DEFAULT_SIDEBAR_BACKDROP_POSITION,
  DEFAULT_SIDEBAR_BACKDROP_SCALE,
  getSavedCustomSidebarBackdrop,
  hasDefaultCustomSidebarBackdropFraming,
  MAX_SIDEBAR_BACKDROP_BLUR,
  MAX_SIDEBAR_BACKDROP_OPACITY,
  MAX_SIDEBAR_BACKDROP_POSITION,
  MAX_SIDEBAR_BACKDROP_SCALE,
  MIN_SIDEBAR_BACKDROP_BLUR,
  MIN_SIDEBAR_BACKDROP_OPACITY,
  MIN_SIDEBAR_BACKDROP_POSITION,
  MIN_SIDEBAR_BACKDROP_SCALE,
  saveCustomSidebarBackdrop,
  setCustomSidebarBackdropPreview,
  useSidebarBackdropDialogStore,
  type CustomSidebarBackdrop,
} from "../../sidebarBackdropStore";
import {
  CustomBackdropLayer,
  StageBackdropArt,
  useSidebarStageBackdropVariant,
} from "../SidebarStageBackdrop";
import { useSidebarLayoutStyle } from "../../sidebarLayoutStyleStore";
import { Alert } from "../ui/alert";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { stackedThreadToast, toastManager } from "../ui/toast";

function sliderProgressStyle(value: number, min: number, max: number): CSSProperties {
  const ratio = max > min ? (value - min) / (max - min) : 0;
  return {
    "--settings-slider-progress": `${ratio * 100}%`,
    "--settings-slider-fill-offset": `${0.5 - ratio}rem`,
  } as CSSProperties;
}

function initialUrlFieldValue(backdrop: CustomSidebarBackdrop | null): string {
  if (!backdrop) return "";
  return backdrop.src.startsWith("http://") || backdrop.src.startsWith("https://")
    ? backdrop.src
    : "";
}

function imageErrorMessage(
  code: CustomSidebarBackdropImageErrorCode,
  resolve: (message: string | Msg) => string,
): string {
  switch (code) {
    case "invalid-url":
      return resolve(msg("Enter a valid http(s) image URL."));
    case "unsupported-type":
      return resolve(msg("Choose an image file (PNG, JPG, WebP, GIF, SVG, or AVIF)."));
    case "file-too-large":
      return resolve(msg("Image file is too large. Choose a file under 20 MB."));
    case "encoded-too-large":
      return resolve(msg("Image is still too large for browser storage. Try a smaller image."));
    case "decode-failed":
      return resolve(msg("Could not read this image. Try another file."));
  }
}

function clampPosition(value: number): number {
  return Math.min(
    MAX_SIDEBAR_BACKDROP_POSITION,
    Math.max(MIN_SIDEBAR_BACKDROP_POSITION, Math.round(value)),
  );
}

interface DragOrigin {
  readonly pointerId: number;
  readonly clientX: number;
  readonly clientY: number;
  readonly startX: number;
  readonly startY: number;
  readonly width: number;
  readonly height: number;
}

function SidebarBackdropSliderField({
  id,
  label,
  valueLabel,
  value,
  min,
  max,
  step,
  onChange,
}: {
  id: string;
  label: string;
  valueLabel: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-medium text-foreground" htmlFor={id}>
          {label}
        </label>
        <output
          className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs tabular-nums text-foreground"
          htmlFor={id}
        >
          {valueLabel}
        </output>
      </div>
      <input
        aria-label={label}
        className="settings-slider w-full"
        id={id}
        max={max}
        min={min}
        onChange={(event) => {
          const next = Number(event.currentTarget.value);
          if (Number.isFinite(next)) onChange(next);
        }}
        step={step}
        style={sliderProgressStyle(value, min, max)}
        type="range"
        value={value}
      />
    </div>
  );
}

function SidebarBackdropDialogContent() {
  const gt = useGT();
  const m = useMessages();
  const environmentIdentificationMode = useEnvironmentIdentificationMode();
  const fallbackVariant = useSidebarStageBackdropVariant(environmentIdentificationMode);
  const isCardsLayout = useSidebarLayoutStyle() === "cards";

  const [draft, setDraft] = useState<CustomSidebarBackdrop | null>(() =>
    getSavedCustomSidebarBackdrop(),
  );
  const [urlInput, setUrlInput] = useState(() =>
    initialUrlFieldValue(getSavedCustomSidebarBackdrop()),
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [imageLoadFailed, setImageLoadFailed] = useState(false);
  const [isProcessingFile, setIsProcessingFile] = useState(false);
  const [isDropTarget, setIsDropTarget] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragOriginRef = useRef<DragOrigin | null>(null);

  const updateDraft = (next: CustomSidebarBackdrop | null) => {
    setDraft(next);
    setCustomSidebarBackdropPreview(next);
  };

  const applyBackdropSrc = (src: string, nextUrlField: string) => {
    const next = draft ? { ...draft, src } : createDefaultCustomSidebarBackdrop(src);
    setErrorMessage(null);
    setImageLoadFailed(false);
    setUrlInput(nextUrlField);
    updateDraft(next);
  };

  const handleImageFile = async (file: File) => {
    setIsProcessingFile(true);
    setErrorMessage(null);
    const result = await prepareCustomSidebarBackdropFile(file);
    setIsProcessingFile(false);
    if (!result.ok) {
      setErrorMessage(imageErrorMessage(result.error, m));
      return;
    }
    applyBackdropSrc(result.src, "");
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    void handleImageFile(file);
  };

  const handleUrlSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const normalized = normalizeCustomSidebarBackdropUrl(urlInput);
    if (!normalized) {
      setErrorMessage(imageErrorMessage("invalid-url", m));
      return;
    }
    applyBackdropSrc(normalized, normalized.startsWith("data:") ? "" : normalized);
  };

  const handleDragEnter = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDropTarget(true);
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDropTarget(true);
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setIsDropTarget(false);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDropTarget(false);
    const file = extractImageFileFromTransfer(event.dataTransfer);
    if (!file) {
      setErrorMessage(imageErrorMessage("unsupported-type", m));
      return;
    }
    void handleImageFile(file);
  };

  const handlePaste = (event: ClipboardEvent<HTMLDivElement>) => {
    const file = extractImageFileFromTransfer(event.clipboardData);
    if (!file) return;
    event.preventDefault();
    void handleImageFile(file);
  };

  const handlePreviewPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!draft || event.button !== 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    dragOriginRef.current = {
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      startX: draft.positionX,
      startY: draft.positionY,
      width: Math.max(rect.width, 200),
      height: Math.max(rect.height, 80),
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePreviewPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const origin = dragOriginRef.current;
    if (!origin || origin.pointerId !== event.pointerId || !draft) return;
    const deltaX = event.clientX - origin.clientX;
    const deltaY = event.clientY - origin.clientY;
    const nextX = clampPosition(origin.startX - (deltaX / origin.width) * 100);
    const nextY = clampPosition(origin.startY - (deltaY / origin.height) * 100);
    if (nextX === draft.positionX && nextY === draft.positionY) return;
    updateDraft({ ...draft, positionX: nextX, positionY: nextY });
  };

  const handlePreviewPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (dragOriginRef.current?.pointerId === event.pointerId) {
      dragOriginRef.current = null;
    }
  };

  const handleResetFraming = () => {
    if (!draft) return;
    updateDraft({
      ...draft,
      positionX: DEFAULT_SIDEBAR_BACKDROP_POSITION,
      positionY: DEFAULT_SIDEBAR_BACKDROP_POSITION,
      scale: DEFAULT_SIDEBAR_BACKDROP_SCALE,
      opacity: DEFAULT_SIDEBAR_BACKDROP_OPACITY,
      blur: DEFAULT_SIDEBAR_BACKDROP_BLUR,
    });
  };

  const handleUseDefault = () => {
    setErrorMessage(null);
    setImageLoadFailed(false);
    setUrlInput("");
    updateDraft(null);
  };

  const handleSave = () => {
    if (!saveCustomSidebarBackdrop(draft)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: m(msg("Could not save header image")),
          description: m(msg("Browser storage is full or unavailable. Try a smaller image.")),
        }),
      );
      return;
    }
    closeSidebarBackdropDialog();
  };

  const previewHasBackdrop = draft !== null || fallbackVariant !== null;
  const framingIsDirty = draft !== null && !hasDefaultCustomSidebarBackdropFraming(draft);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) closeSidebarBackdropDialog();
      }}
    >
      <DialogPopup className="max-w-lg" onPaste={handlePaste}>
        <DialogHeader>
          <DialogTitle>
            <T>Sidebar header image</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Customize the banner behind the sidebar header. Upload, drop, paste, or enter an image
              URL.
            </T>
          </DialogDescription>
        </DialogHeader>

        <DialogPanel>
          <div className="space-y-4">
            <div
              className={cn(
                "relative overflow-hidden rounded-xl border bg-sidebar transition-colors",
                isDropTarget ? "border-ring ring-2 ring-ring/30" : "border-border/80",
                draft ? "cursor-grab touch-none select-none active:cursor-grabbing" : "",
              )}
              onDragEnter={handleDragEnter}
              onDragLeave={handleDragLeave}
              onDragOver={handleDragOver}
              onDrop={handleDrop}
              onPointerCancel={handlePreviewPointerUp}
              onPointerDown={handlePreviewPointerDown}
              onPointerMove={handlePreviewPointerMove}
              onPointerUp={handlePreviewPointerUp}
            >
              <div
                className={cn("relative w-full overflow-hidden", isCardsLayout ? "h-24" : "h-20")}
              >
                {previewHasBackdrop ? (
                  <div
                    aria-hidden
                    className={
                      isCardsLayout
                        ? "pointer-events-none absolute inset-0 z-0 select-none overflow-hidden"
                        : "sidebar-stage-backdrop pointer-events-none absolute inset-x-0 top-0 z-0 h-20 select-none overflow-hidden"
                    }
                  >
                    {draft ? (
                      <CustomBackdropLayer
                        backdrop={draft}
                        onError={() => setImageLoadFailed(true)}
                        onLoad={() => setImageLoadFailed(false)}
                      />
                    ) : fallbackVariant ? (
                      <StageBackdropArt variant={fallbackVariant} />
                    ) : null}
                  </div>
                ) : null}

                <div className="relative z-10 flex h-12 items-center gap-2.5 px-3.5">
                  <div aria-hidden className="flex items-center gap-1.5">
                    <span className="size-2.5 rounded-full bg-error" />
                    <span className="size-2.5 rounded-full bg-warning" />
                    <span className="size-2.5 rounded-full bg-success" />
                  </div>
                  <PanelLeftIcon
                    aria-hidden
                    className={cn(
                      "ml-1 size-3.5",
                      previewHasBackdrop ? "text-white/85" : "text-muted-foreground",
                    )}
                  />
                  <span
                    className={cn(
                      "inline-flex items-baseline gap-1 text-sm font-medium tracking-tight",
                      previewHasBackdrop ? "text-white" : "text-foreground",
                    )}
                  >
                    {/* oxlint-disable-next-line t3code/no-untranslated-copy -- product wordmark */}
                    <span className="shrink-0 font-bold">{"Kou"}</span>
                    <span
                      className={previewHasBackdrop ? "text-white/70" : "text-muted-foreground"}
                    >
                      {/* oxlint-disable-next-line t3code/no-untranslated-copy -- product wordmark */}
                      {"Code"}
                    </span>
                  </span>
                  <div
                    aria-hidden
                    className={cn(
                      "ml-0.5 flex items-center gap-1.5",
                      previewHasBackdrop ? "text-white/70" : "text-muted-foreground",
                    )}
                  >
                    <ArrowLeftIcon className="size-3" />
                    <ArrowRightIcon className="size-3" />
                  </div>
                </div>
              </div>

              {!isCardsLayout ? (
                <div
                  aria-hidden
                  className="flex items-center gap-2 px-3.5 pb-2.5 text-xs text-muted-foreground/75"
                >
                  <SearchIcon className="size-3.5" />
                  <span>
                    <T>Search</T>
                  </span>
                </div>
              ) : null}
            </div>

            {draft ? (
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>
                  <T>Drag the preview to reposition, or drop a new image onto it.</T>
                </span>
                {framingIsDirty ? (
                  <Button onClick={handleResetFraming} size="xs" variant="ghost">
                    <RotateCcwIcon className="size-3" />
                    <T>Reset framing</T>
                  </Button>
                ) : null}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                <T>Drop an image on the preview, paste from clipboard, or pick a file below.</T>
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                accept="image/*"
                className="sr-only"
                onChange={handleFileChange}
                type="file"
              />
              <Button
                disabled={isProcessingFile}
                onClick={() => fileInputRef.current?.click()}
                size="sm"
                variant="outline"
              >
                <UploadIcon className="size-3.5" />
                {isProcessingFile ? gt`Loading…` : draft ? gt`Replace image` : gt`Choose image`}
              </Button>
              <form className="flex min-w-0 flex-1 items-center gap-2" onSubmit={handleUrlSubmit}>
                <div className="min-w-0 flex-1">
                  <Input
                    aria-label={gt`Image URL`}
                    onChange={(event) => {
                      setUrlInput(event.currentTarget.value);
                      if (errorMessage) setErrorMessage(null);
                    }}
                    placeholder={gt`Paste image URL (https://…)`}
                    size="sm"
                    type="url"
                    value={urlInput}
                  />
                </div>
                <Button
                  disabled={!urlInput.trim() || isProcessingFile}
                  size="sm"
                  type="submit"
                  variant="outline"
                >
                  <ImageIcon className="size-3.5" />
                  <T>Apply</T>
                </Button>
              </form>
            </div>

            {imageLoadFailed ? (
              <Alert aria-live="polite" variant="warning">
                <T>
                  Could not load the image from this URL. Check the address or upload a file
                  instead.
                </T>
              </Alert>
            ) : null}

            {errorMessage ? (
              <Alert aria-live="polite" variant="error">
                {errorMessage}
              </Alert>
            ) : null}

            {draft ? (
              <div className="grid grid-cols-1 gap-x-5 gap-y-3 rounded-xl border border-border/70 bg-muted/20 p-3.5 sm:grid-cols-2">
                <SidebarBackdropSliderField
                  id="sidebar-backdrop-position-y"
                  label={gt`Vertical position`}
                  max={MAX_SIDEBAR_BACKDROP_POSITION}
                  min={MIN_SIDEBAR_BACKDROP_POSITION}
                  onChange={(positionY) => updateDraft({ ...draft, positionY })}
                  step={1}
                  value={draft.positionY}
                  valueLabel={`${draft.positionY}%`}
                />
                <SidebarBackdropSliderField
                  id="sidebar-backdrop-scale"
                  label={gt`Zoom`}
                  max={MAX_SIDEBAR_BACKDROP_SCALE}
                  min={MIN_SIDEBAR_BACKDROP_SCALE}
                  onChange={(scale) => updateDraft({ ...draft, scale })}
                  step={5}
                  value={draft.scale}
                  valueLabel={`${draft.scale}%`}
                />
                <SidebarBackdropSliderField
                  id="sidebar-backdrop-opacity"
                  label={gt`Opacity`}
                  max={MAX_SIDEBAR_BACKDROP_OPACITY}
                  min={MIN_SIDEBAR_BACKDROP_OPACITY}
                  onChange={(opacity) => updateDraft({ ...draft, opacity })}
                  step={5}
                  value={draft.opacity}
                  valueLabel={`${draft.opacity}%`}
                />
                <SidebarBackdropSliderField
                  id="sidebar-backdrop-blur"
                  label={gt`Blur`}
                  max={MAX_SIDEBAR_BACKDROP_BLUR}
                  min={MIN_SIDEBAR_BACKDROP_BLUR}
                  onChange={(blur) => updateDraft({ ...draft, blur })}
                  step={1}
                  value={draft.blur}
                  valueLabel={`${draft.blur} px`}
                />
              </div>
            ) : null}
          </div>
        </DialogPanel>

        <DialogFooter className="sm:justify-between">
          <div>
            {draft ? (
              <Button onClick={handleUseDefault} size="sm" variant="ghost">
                <T>Use default</T>
              </Button>
            ) : null}
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button onClick={closeSidebarBackdropDialog} size="sm" variant="ghost">
              <T>Cancel</T>
            </Button>
            <Button disabled={isProcessingFile} onClick={handleSave} size="sm">
              <T>Save</T>
            </Button>
          </div>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

export function SidebarBackdropDialogHost() {
  const sessionId = useSidebarBackdropDialogStore((store) => store.sessionId);
  if (sessionId === null) return null;
  return <SidebarBackdropDialogContent key={sessionId} />;
}
