import { useState, useCallback, useEffect } from 'react';
import { getAccomplish } from '@/lib/accomplish';

interface ScreenshotSectionProps {
  visible: boolean;
}

export function ScreenshotSection({ visible }: ScreenshotSectionProps) {
  const [ttlMinutes, setTtlMinutes] = useState(60);
  const [savePath, setSavePath] = useState('');
  const [loading, setLoading] = useState(true);
  const [saved, setSaved] = useState(false);
  const accomplish = getAccomplish();

  useEffect(() => {
    if (!visible) {
      return;
    }
    accomplish
      .getScreenshotConfig()
      .then((config) => {
        setTtlMinutes(config.ttlMinutes);
        setSavePath(config.savePath);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [visible, accomplish]);

  const handleSave = useCallback(async () => {
    const clampedTtl = Math.max(1, Math.min(1440, ttlMinutes));
    await accomplish.setScreenshotConfig({
      ttlMinutes: clampedTtl,
      savePath: savePath.trim(),
    });
    setTtlMinutes(clampedTtl);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }, [ttlMinutes, savePath, accomplish]);

  if (loading || !visible) {
    return null;
  }

  return (
    <div className="rounded-lg border border-border bg-card p-5">
      <div className="font-medium text-foreground">Screenshot Settings</div>
      <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
        Configure how browser screenshots are stored. Screenshots are saved to disk so
        vision-capable models can analyze charts and pages.
      </p>

      <div className="mt-4 space-y-4">
        <div>
          <label
            htmlFor="screenshot-ttl"
            className="block text-sm font-medium text-foreground mb-1"
          >
            Auto-delete after (minutes)
          </label>
          <input
            id="screenshot-ttl"
            type="number"
            min={1}
            max={1440}
            value={ttlMinutes}
            onChange={(e) => setTtlMinutes(Number(e.target.value))}
            className="w-32 rounded-md border border-input bg-background px-3 py-1.5 text-sm text-foreground"
          />
          <p className="mt-1 text-xs text-muted-foreground">
            1–1440 minutes (default: 60 = 1 hour)
          </p>
        </div>

        <div>
          <label
            htmlFor="screenshot-path"
            className="block text-sm font-medium text-foreground mb-1"
          >
            Save directory (optional)
          </label>
          <input
            id="screenshot-path"
            type="text"
            value={savePath}
            onChange={(e) => setSavePath(e.target.value)}
            placeholder="Leave empty for system temp directory"
            className="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm text-foreground placeholder:text-muted-foreground"
          />
          <p className="mt-1 text-xs text-muted-foreground">
            Absolute path to a folder. Leave blank to use the system temp directory.
          </p>
        </div>

        <button
          type="button"
          onClick={handleSave}
          className="rounded-md bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 transition-colors"
        >
          {saved ? 'Saved!' : 'Save'}
        </button>
      </div>
    </div>
  );
}
