type Rectangle = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export const OVERLAY_WINDOW_WIDTH = 176;
export const OVERLAY_WINDOW_HEIGHT = 64;
const WINDOW_BOTTOM_INSET = 72;

export const getOverlayBounds = (workArea: Rectangle): Rectangle => ({
  width: OVERLAY_WINDOW_WIDTH,
  height: OVERLAY_WINDOW_HEIGHT,
  x: Math.round(
    workArea.x + (workArea.width - OVERLAY_WINDOW_WIDTH) / 2,
  ),
  y:
    workArea.y +
    workArea.height -
    OVERLAY_WINDOW_HEIGHT -
    WINDOW_BOTTOM_INSET,
});
