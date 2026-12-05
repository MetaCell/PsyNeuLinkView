import * as React from 'react';
import { Box, Tooltip, Typography } from '@mui/material';
import ModelSingleton from '../../../../model/ModelSingleton';

// Bigger matrices are cut to this many rows and columns, with a note saying so.
const MAX_SHOWN = 8;

const format = (value) => {
  if (typeof value !== 'number') return String(value);
  if (Number.isInteger(value)) return value.toFixed(1);
  return Number(value.toPrecision(3)).toString();
};

/**
 * The weights of one link: "SENDER → RECEIVER" and its matrix, one row per sending unit and
 * one column per receiving unit.
 */
const WeightsTable = ({ weights }) => {
  const { sender, receiver, matrix } = weights;
  const rows = matrix || [];
  const columns = rows.length > 0 ? rows[0].length : 0;
  const cut = rows.length > MAX_SHOWN || columns > MAX_SHOWN;
  return (
    <Box sx={{ p: 0.5 }}>
      <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.5 }}>
        {sender} → {receiver}
      </Typography>
      {matrix ? (
        <>
          <Box
            component="table"
            sx={{ borderCollapse: 'collapse', fontVariantNumeric: 'tabular-nums' }}
          >
            <tbody>
              {rows.slice(0, MAX_SHOWN).map((row, i) => (
                <tr key={i}>
                  {row.slice(0, MAX_SHOWN).map((value, j) => (
                    <Box
                      component="td"
                      key={j}
                      sx={{ px: 0.75, py: 0.25, textAlign: 'right', opacity: value === 0 ? 0.5 : 1 }}
                    >
                      {format(value)}
                    </Box>
                  ))}
                </tr>
              ))}
            </tbody>
          </Box>
          <Typography variant="caption" sx={{ display: 'block', mt: 0.5, opacity: 0.8 }}>
            {rows.length} × {columns} weights{cut ? `, showing the first ${MAX_SHOWN} × ${MAX_SHOWN}` : ''}
          </Typography>
        </>
      ) : (
        <Typography variant="caption">Weights not available</Typography>
      )}
    </Box>
  );
};

/**
 * While the pointer is over a link in the diagram, shows that link's weights next to it.
 *
 * Links are drawn under the nodes, so inside a composition its box covers them and they never
 * get pointer events themselves. Instead this listens to the pointer and asks the browser for
 * everything under it, covered or not (document.elementsFromPoint). A link's hover strip
 * (CustomLinkWidget) counts unless a mechanism is above it; a composition's box doesn't block.
 * Links drawn on top of each other (both directions between two layers) are all shown.
 * Clicking is unchanged.
 */
const linksUnderPointer = (x, y) => {
  // Every link there: two links between the same layers in opposite directions are drawn on
  // the same line, so the pointer is on both.
  const links = [];
  for (const el of document.elementsFromPoint(x, y)) {
    if (el.classList && el.classList.contains('link-hover-strip')) {
      links.push(el);
      continue;
    }
    const node = el.closest && el.closest('.node[data-nodeid]');
    // A mechanism (not a composition's box) is on top: the pointer is on it, not on a link.
    if (node && node.querySelector('.primary-node')) {
      break;
    }
    // Outside the diagram (menus, sidebars, dialogs): no tooltip.
    if (el.classList && (el.classList.contains('MuiDialog-container') || el.tagName === 'HEADER')) {
      break;
    }
  }
  return links;
};

const LinkWeightsHover = () => {
  const [hover, setHover] = React.useState(null);
  React.useEffect(() => {
    let frame = null;
    const onMove = (event) => {
      const { clientX, clientY } = event;
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const seen = new Set();
        const weights = [];
        for (const strip of linksUnderPointer(clientX, clientY)) {
          const key = `${strip.dataset.sender}\u0000${strip.dataset.receiver}`;
          if (seen.has(key)) continue;
          seen.add(key);
          weights.push(...ModelSingleton.getWeights(strip.dataset.sender, strip.dataset.receiver));
        }
        setHover(weights.length > 0 ? { x: clientX, y: clientY, weights } : null);
      });
    };
    const onLeave = () => setHover(null);
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseleave', onLeave);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseleave', onLeave);
    };
  }, []);

  return (
    <Tooltip
      open={hover !== null}
      placement="bottom-start"
      title={hover ? hover.weights.map((w, i) => <WeightsTable key={i} weights={w} />) : ''}
      PopperProps={{ modifiers: [{ name: 'offset', options: { offset: [12, 12] } }] }}
    >
      <span
        style={{
          position: 'fixed',
          left: hover ? hover.x : 0,
          top: hover ? hover.y : 0,
          width: 0,
          height: 0,
          pointerEvents: 'none',
        }}
      />
    </Tooltip>
  );
};

export default LinkWeightsHover;
