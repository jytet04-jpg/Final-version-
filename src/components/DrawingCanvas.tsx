import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Eraser, Pen, Redo2, Trash2, Undo2, X } from 'lucide-react';
import { PaperStyle } from '../types/models';
import { useResolvedAttachmentUrl } from '../utils/useResolvedAttachmentUrl';

interface StrokePath {
  points: { x: number; y: number }[];
  color: string;
  width: number;
  isEraser: boolean;
}

interface DrawingCanvasProps {
  initialImageDataUrl?: string | null;
  initialPaperStyle?: PaperStyle;
  onSaveDrawing: (dataUrl: string, paperStyle: PaperStyle) => void;
  onCancel: () => void;
}

const COLOR_OPTIONS = [
  '#111111',
  '#7C4DFF',
  '#1E88E5',
  '#43A047',
  '#FB8C00',
  '#E53935',
  '#8E24AA',
];

export function DrawingCanvas({
  initialImageDataUrl,
  initialPaperStyle = 'BLANK',
  onSaveDrawing,
  onCancel,
}: DrawingCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const inkCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const logicalSizeRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });

  const [paths, setPaths] = useState<StrokePath[]>([]);
  const [undonePaths, setUndonePaths] = useState<StrokePath[]>([]);
  const [activePath, setActivePath] = useState<StrokePath | null>(null);
  const [selectedColor, setSelectedColor] = useState('#111111');
  const [strokeWidth, setStrokeWidth] = useState(5);
  const [isEraser, setIsEraser] = useState(false);
  const [paperStyle, setPaperStyle] = useState<PaperStyle>(initialPaperStyle);
  const [bgImage, setBgImage] = useState<HTMLImageElement | null>(null);

  useEffect(() => {
    setPaperStyle(initialPaperStyle || 'BLANK');
  }, [initialPaperStyle]);

  const resolvedInitialImageUrl = useResolvedAttachmentUrl(
    initialImageDataUrl || undefined,
    'image/png',
    'image/'
  );

  const pathsRef = useRef<StrokePath[]>(paths);
  pathsRef.current = paths;
  const activePathRef = useRef<StrokePath | null>(activePath);
  activePathRef.current = activePath;

  useEffect(() => {
    if (!resolvedInitialImageUrl) {
      setBgImage(null);
      return;
    }
    const img = new Image();
    img.onload = () => setBgImage(img);
    img.src = resolvedInitialImageUrl;
  }, [resolvedInitialImageUrl]);

  const drawScene = useCallback(
    (
      ctx: CanvasRenderingContext2D,
      width: number,
      height: number,
      dpr: number,
      allPaths: StrokePath[],
      current: StrokePath | null
    ) => {
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);

      // 1. Paper background layer (underneath ink & loaded sketch)
      ctx.save();
      if (paperStyle === 'RULED') {
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.4)';
        ctx.lineWidth = 1;
        for (let y = 36; y < height; y += 36) {
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(width, y);
          ctx.stroke();
        }
      } else if (paperStyle === 'GRID') {
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.3)';
        ctx.lineWidth = 1;
        for (let x = 32; x < width; x += 32) {
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, height);
          ctx.stroke();
        }
        for (let y = 32; y < height; y += 32) {
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(width, y);
          ctx.stroke();
        }
      } else if (paperStyle === 'DOTTED') {
        ctx.fillStyle = 'rgba(148, 163, 184, 0.55)';
        for (let x = 24; x < width; x += 24) {
          for (let y = 24; y < height; y += 24) {
            ctx.beginPath();
            ctx.arc(x, y, 1.5, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
      ctx.restore();

      // 2. Render background image + strokes on an offscreen ink layer so Eraser
      // uses destination-out without painting white stripes over paper lines
      if (!inkCanvasRef.current) {
        inkCanvasRef.current = document.createElement('canvas');
      }
      const inkCanvas = inkCanvasRef.current;
      const targetPixelW = Math.max(1, Math.floor(width * dpr));
      const targetPixelH = Math.max(1, Math.floor(height * dpr));
      if (inkCanvas.width !== targetPixelW || inkCanvas.height !== targetPixelH) {
        inkCanvas.width = targetPixelW;
        inkCanvas.height = targetPixelH;
      }

      const inkCtx = inkCanvas.getContext('2d');
      if (inkCtx) {
        inkCtx.save();
        inkCtx.setTransform(1, 0, 0, 1, 0, 0);
        inkCtx.clearRect(0, 0, targetPixelW, targetPixelH);
        inkCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        inkCtx.globalCompositeOperation = 'source-over';

        if (bgImage && bgImage.naturalWidth > 0 && bgImage.naturalHeight > 0) {
          const scale = Math.min(width / bgImage.naturalWidth, height / bgImage.naturalHeight);
          const drawW = bgImage.naturalWidth * scale;
          const drawH = bgImage.naturalHeight * scale;
          const drawX = (width - drawW) / 2;
          const drawY = (height - drawH) / 2;
          inkCtx.drawImage(bgImage, drawX, drawY, drawW, drawH);
        }

        const renderList = current ? [...allPaths, current] : allPaths;
        for (const stroke of renderList) {
          if (stroke.points.length < 1) continue;
          inkCtx.save();
          inkCtx.lineCap = 'round';
          inkCtx.lineJoin = 'round';
          if (stroke.isEraser) {
            inkCtx.globalCompositeOperation = 'destination-out';
            inkCtx.strokeStyle = 'rgba(0,0,0,1)';
            inkCtx.lineWidth = stroke.width * 2.5;
          } else {
            inkCtx.globalCompositeOperation = 'source-over';
            inkCtx.strokeStyle = stroke.color;
            inkCtx.lineWidth = stroke.width;
          }
          inkCtx.beginPath();
          inkCtx.moveTo(stroke.points[0].x, stroke.points[0].y);
          for (let i = 1; i < stroke.points.length; i++) {
            inkCtx.lineTo(stroke.points[i].x, stroke.points[i].y);
          }
          if (stroke.points.length === 1) {
            inkCtx.lineTo(stroke.points[0].x + 0.01, stroke.points[0].y + 0.01);
          }
          inkCtx.stroke();
          inkCtx.restore();
        }
        inkCtx.restore();

        // 3. Composite ink layer onto paper background
        // Use 'multiply' when a ruled/grid/dotted paper style is active so white
        // pixels from a loaded PNG sketch don't cover paper lines
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalCompositeOperation = paperStyle === 'BLANK' ? 'source-over' : 'multiply';
        ctx.drawImage(inkCanvas, 0, 0);
        ctx.restore();
      }

      ctx.restore();
    },
    [bgImage, paperStyle]
  );

  const drawSceneRef = useRef(drawScene);
  drawSceneRef.current = drawScene;

  // Sync canvas dimensions once on mount/container resize (high-DPI aware)
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const updateSize = () => {
      const rect = container.getBoundingClientRect();
      const cssWidth = Math.floor(rect.width);
      const cssHeight = Math.floor(rect.height);
      if (cssWidth <= 0 || cssHeight <= 0) return;

      const prevSize = logicalSizeRef.current;
      if (
        prevSize.width > 0 &&
        prevSize.height > 0 &&
        (prevSize.width !== cssWidth || prevSize.height !== cssHeight)
      ) {
        const sx = cssWidth / prevSize.width;
        const sy = cssHeight / prevSize.height;
        const rescale = (list: StrokePath[]) =>
          list.map((s) => ({
            ...s,
            points: s.points.map((pt) => ({ x: pt.x * sx, y: pt.y * sy })),
          }));
        setPaths((prev) => (prev.length > 0 ? rescale(prev) : prev));
        setUndonePaths((prev) => (prev.length > 0 ? rescale(prev) : prev));
      }
      logicalSizeRef.current = { width: cssWidth, height: cssHeight };

      const dpr = Math.max(1, window.devicePixelRatio || 1);
      const pixelW = Math.floor(cssWidth * dpr);
      const pixelH = Math.floor(cssHeight * dpr);
      if (canvas.width !== pixelW || canvas.height !== pixelH) {
        canvas.width = pixelW;
        canvas.height = pixelH;
      }
      const ctx = canvas.getContext('2d');
      if (ctx) {
        drawSceneRef.current(
          ctx,
          cssWidth,
          cssHeight,
          dpr,
          pathsRef.current,
          activePathRef.current
        );
      }
    };

    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  // Repaint strokes & background style without recreating ResizeObserver
  useEffect(() => {
    const canvas = canvasRef.current;
    const { width, height } = logicalSizeRef.current;
    if (!canvas || width <= 0 || height <= 0) return;
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      drawScene(ctx, width, height, dpr, paths, activePath);
    }
  }, [paths, activePath, drawScene]);

  const getPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getPoint(e);
    setUndonePaths([]);
    setActivePath({
      points: [pt],
      color: selectedColor,
      width: strokeWidth,
      isEraser,
    });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!activePath) return;
    const pt = getPoint(e);
    setActivePath((prev) =>
      prev ? { ...prev, points: [...prev.points, pt] } : null
    );
  };

  const handlePointerUp = () => {
    if (!activePath) return;
    setPaths((prev) => [...prev, activePath]);
    setActivePath(null);
  };

  const handleUndo = () => {
    if (paths.length === 0) return;
    const last = paths[paths.length - 1];
    setPaths((prev) => prev.slice(0, -1));
    setUndonePaths((prev) => [...prev, last]);
  };

  const handleRedo = () => {
    if (undonePaths.length === 0) return;
    const next = undonePaths[undonePaths.length - 1];
    setUndonePaths((prev) => prev.slice(0, -1));
    setPaths((prev) => [...prev, next]);
  };

  const handleClear = () => {
    setPaths([]);
    setUndonePaths([]);
    setBgImage(null);
  };

  const handleSave = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { width, height } = logicalSizeRef.current;
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const ctx = canvas.getContext('2d');
    if (ctx && width > 0 && height > 0) {
      drawScene(ctx, width, height, dpr, paths, activePath);
    }
    const exportCanvas = inkCanvasRef.current || canvas;
    onSaveDrawing(exportCanvas.toDataURL('image/png'), paperStyle);
  };

  return (
    <div className="flex h-full flex-col bg-[#F8F6FC] dark:bg-[#0F0C1B] text-[#1C1833] dark:text-[#F0EBF9]">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] px-4 py-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg p-2 hover:bg-black/5 dark:hover:bg-white/10"
            aria-label="Cancel drawing"
          >
            <X className="h-5 w-5" />
          </button>
          <h2 className="font-display text-base font-bold">Sketch Note</h2>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleUndo}
            disabled={paths.length === 0}
            className="rounded-lg p-2 hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-40"
            title="Undo"
          >
            <Undo2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={undonePaths.length === 0}
            className="rounded-lg p-2 hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-40"
            title="Redo"
          >
            <Redo2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={handleClear}
            className="rounded-lg p-2 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
            title="Clear Canvas"
          >
            <Trash2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="rounded-xl bg-[#673AB7] hover:bg-[#5E35B1] px-4 py-2 text-sm font-semibold text-white transition-colors"
          >
            Save Sketch
          </button>
        </div>
      </div>

      {/* Tool Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E0D7F4] dark:border-[#362F4A] bg-white/80 dark:bg-[#18132B]/80 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setIsEraser(false)}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              !isEraser
                ? 'bg-[#EDE7F6] dark:bg-[#282046] text-[#311B92] dark:text-[#EDE7F6]'
                : 'text-[#4A4458] dark:text-[#C8C0DD] hover:bg-black/5 dark:hover:bg-white/10'
            }`}
          >
            <Pen className="h-3.5 w-3.5" />
            <span>Pen</span>
          </button>
          <button
            type="button"
            onClick={() => setIsEraser(true)}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              isEraser
                ? 'bg-[#EDE7F6] dark:bg-[#282046] text-[#311B92] dark:text-[#EDE7F6]'
                : 'text-[#4A4458] dark:text-[#C8C0DD] hover:bg-black/5 dark:hover:bg-white/10'
            }`}
          >
            <Eraser className="h-3.5 w-3.5" />
            <span>Eraser</span>
          </button>

          <select
            value={paperStyle}
            onChange={(e) => setPaperStyle(e.target.value as PaperStyle)}
            aria-label="Paper style"
            className="ml-2 rounded-lg border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#1E1835] px-2.5 py-1.5 text-xs font-medium"
          >
            <option value="BLANK">Paper: Blank</option>
            <option value="DOTTED">Paper: Dotted</option>
            <option value="RULED">Paper: Ruled</option>
            <option value="GRID">Paper: Grid</option>
          </select>
        </div>

        <div className="flex items-center gap-3">
          {!isEraser && (
            <div className="flex items-center gap-1.5">
              {COLOR_OPTIONS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setSelectedColor(hex)}
                  style={{ backgroundColor: hex }}
                  className={`h-6 w-6 rounded-full transition-transform ${
                    selectedColor === hex
                      ? 'ring-2 ring-offset-2 ring-[#7C4DFF] scale-110'
                      : 'opacity-80 hover:opacity-100'
                  }`}
                  aria-label={`Color ${hex}`}
                />
              ))}
            </div>
          )}

          <div className="flex items-center gap-2 text-xs">
            <span className="text-[#4A4458] dark:text-[#C8C0DD]">Size</span>
            <input
              type="range"
              min={2}
              max={24}
              value={strokeWidth}
              onChange={(e) => setStrokeWidth(Number(e.target.value))}
              className="w-24 accent-[#673AB7]"
            />
            <span className="w-6 tabular-nums font-mono">{strokeWidth}</span>
          </div>
        </div>
      </div>

      {/* Canvas Container */}
      <div ref={containerRef} className="flex-1 p-4">
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className="h-full w-full rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white shadow-sm touch-none cursor-crosshair"
        />
      </div>
    </div>
  );
}
