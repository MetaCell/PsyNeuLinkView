import React from 'react';
import { Box, IconButton, Tooltip, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import RemoveIcon from '@mui/icons-material/Remove';
import FitScreenIcon from '@mui/icons-material/FitScreen';
import vars from '../../../assets/styles/variables';
import { fitToWindow, onActiveEngine, zoomBy, zoomTo, visibleArea } from './canvasNavigation';

const { breadcrumbTextColor } = vars;
const STEP = 1.25;

/**
 * Zoom out, the zoom level (click: back to 100%), zoom in, and fit the model to the window, at
 * the bottom left of the canvas. Styled like the tool bar on the left.
 */
export const ZoomControls = () => {
  const [engine, setEngine] = React.useState(null);
  const [zoom, setZoom] = React.useState(100);

  React.useEffect(() => onActiveEngine(setEngine), []);
  React.useEffect(() => {
    if (!engine) return undefined;
    const model = engine.getModel();
    setZoom(model.getZoomLevel());
    const handle = model.registerListener({ zoomUpdated: (e) => setZoom(e.zoom) });
    return () => handle.deregister();
  }, [engine]);

  if (!engine) return null;
  const button = (label, onClick, icon) => (
    <Tooltip title={label} placement="top">
      <IconButton aria-label={label} size="small" onClick={onClick} sx={{ color: breadcrumbTextColor }}>
        {icon}
      </IconButton>
    </Tooltip>
  );
  const resetZoom = () => {
    const area = visibleArea(engine);
    if (area) zoomTo(engine, 100, { x: (area.left + area.right) / 2, y: (area.top + area.bottom) / 2 });
  };

  return (
    <Box
      className="zoom-controls"
      sx={{
        position: 'fixed',
        left: '1rem',
        bottom: '1rem',
        zIndex: 5,
        display: 'flex',
        alignItems: 'center',
        gap: '0.125rem',
        padding: '0.25rem',
        background: '#ffffff',
        border: '1px solid rgba(231, 231, 231, 1)',
        borderRadius: '0.75rem',
        boxShadow: '0 0 3.75rem rgba(0, 0, 0, 0.1), 0 0.5rem 2.5rem -0.625rem rgba(0, 0, 0, 0.1)',
      }}
    >
      {button('Zoom out (⌘ or Ctrl + scroll)', () => zoomBy(engine, 1 / STEP), <RemoveIcon fontSize="small" />)}
      <Tooltip title="Back to 100%" placement="top">
        <Typography
          component="button"
          aria-label="Zoom level"
          onClick={resetZoom}
          sx={{
            border: 0, background: 'none', cursor: 'pointer', minWidth: '3rem', fontSize: '0.8125rem',
            fontWeight: 500, color: breadcrumbTextColor, fontVariantNumeric: 'tabular-nums',
          }}
        >
          {`${Math.round(zoom)}%`}
        </Typography>
      </Tooltip>
      {button('Zoom in (⌘ or Ctrl + scroll)', () => zoomBy(engine, STEP), <AddIcon fontSize="small" />)}
      {button('Fit to window', () => fitToWindow(engine), <FitScreenIcon fontSize="small" />)}
    </Box>
  );
};
