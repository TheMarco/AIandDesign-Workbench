/** Apply the grid of the selected engine within Workbench's supported image range. */
export function imageSize(runtime: string, width: number, height: number) {
  const step = runtime === 'Draw Things' ? 64 : 16;
  function nearest(pixels: number) {
    const bounded = Math.min(1536, Math.max(128, pixels));
    return Math.round(bounded / step) * step;
  }
  return { width: nearest(width), height: nearest(height) };
}
