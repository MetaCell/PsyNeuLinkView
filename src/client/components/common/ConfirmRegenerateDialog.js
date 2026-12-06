import React from "react";
import { Rnd } from "react-rnd";
import { ModalsLayout } from "./ModalsLayout";
import vars from "../../assets/styles/variables";
import { Button, Typography, Stack } from "@mui/material";

const { lightBlack, buttonBorder, listItemActiveBg } = vars;

/**
 * Asks before Run, Update Model or Save As rewrites a hand-written script.
 *
 * Changed values and added layers and links are written into the script line by line. Anything
 * else (something removed or moved to another composition), or additions the backend couldn't
 * place in the script, means PsyNeuLink writing the whole script again from the model, which
 * keeps the model but loses the script's comments, variable names and other code.
 *
 * Usage: `if (!(await confirmRewriteScript())) return;`
 */
let ask = null;

// saveAs: asking about Save As, which writes a new file (the open one isn't touched).
// reason: why the additions couldn't be written line by line (the backend's message), if that's
// why; otherwise something was removed, renamed or moved.
export const confirmRewriteScript = ({ saveAs = false, reason = null } = {}) =>
  ask ? ask(saveAs, reason) : Promise.resolve(window.confirm('Rewrite the script from the diagram?'));

export const ConfirmRegenerateDialog = () => {
  const [pending, setPending] = React.useState(null);

  React.useEffect(() => {
    ask = (saveAs, reason) => new Promise((resolve) => setPending({ resolve, saveAs, reason }));
    return () => { ask = null; };
  }, []);

  if (!pending) return <></>;
  const answer = (value) => {
    pending.resolve(value);
    setPending(null);
  };
  const why = pending.reason
    ? `The layers and links you added can't be written into your script as new lines (${pending.reason}),`
    : 'Layers or links were removed, or a layer was moved to another composition. Changes like ' +
      "these can't be written into your script line by line,";
  const kept = 'PsyNeuLink writes it from the model: every layer, link, weight and setting is kept, ' +
    'and a layer moved out of a composition loses its links there.';
  const text = pending.saveAs
    ? {
      title: 'Save a rewritten copy?',
      what: `${why} so the copy would be a new script. ${kept}`,
      lost: "Your comments, the script's variable names and helper code, and any code that runs or " +
        "plots the model would be missing from the copy. Your original file isn't changed.",
      yes: 'Save the rewritten copy',
    }
    : {
      title: 'Rewrite the script?',
      what: `${why} so the whole script would be written again. ${kept}`,
      lost: "Your comments, the script's variable names and helper code, and any code that runs or " +
        'plots the model would be lost. Make a copy of the file first if you want to keep it.',
      yes: 'Rewrite the script',
    };

  return (
    <Rnd
      size={{ width: "100%", height: "100%" }}
      position={{ x: 0, y: 0 }}
      disableDragging={true}
      enableResizing={false}
      style={{ zIndex: 1305 }}
    >
      <ModalsLayout hasClosingIcon onCloseModal={() => answer(false)}>
        <Stack spacing={2} mb={3}>
          <Typography sx={{ fontSize: '2.5rem', fontWeight: 600, color: lightBlack, lineHeight: 1.2 }}>
            {text.title}
          </Typography>
          <Typography sx={{ fontWeight: 400, fontSize: '14px', lineHeight: '21px' }}>
            {text.what}
          </Typography>
          <Typography sx={{ fontWeight: 400, fontSize: '14px', lineHeight: '21px' }}>
            {text.lost}
          </Typography>
        </Stack>
        <Stack spacing={1}>
          <Button
            variant="contained"
            size="small"
            disableRipple
            sx={{ width: '100%', boxSizing: 'border-box' }}
            onClick={() => answer(true)}
          >
            {text.yes}
          </Button>
          <Button
            variant="text"
            size="small"
            disableRipple
            sx={{ width: '100%', boxSizing: 'border-box', color: listItemActiveBg, border: buttonBorder }}
            onClick={() => answer(false)}
          >
            Cancel
          </Button>
        </Stack>
      </ModalsLayout>
    </Rnd>
  );
};
