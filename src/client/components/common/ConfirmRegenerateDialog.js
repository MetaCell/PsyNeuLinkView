import React from "react";
import { Rnd } from "react-rnd";
import { ModalsLayout } from "./ModalsLayout";
import vars from "../../assets/styles/variables";
import { Button, Typography, Stack } from "@mui/material";

const { lightBlack, buttonBorder, listItemActiveBg } = vars;

/**
 * Asks before Run or Update Model rewrites a hand-written script from the app's model.
 *
 * Changes to a model's structure (layers, links or ports added or removed) can't yet be written
 * into the script line by line, so the whole script would be regenerated from the diagram, which
 * loses what the diagram doesn't show: weights, comments, the script's variables and helper code.
 *
 * Usage: `if (!(await confirmRewriteScript())) return;`
 */
let ask = null;

export const confirmRewriteScript = () =>
  ask ? ask() : Promise.resolve(window.confirm('Rewrite the script from the diagram?'));

export const ConfirmRegenerateDialog = () => {
  const [pending, setPending] = React.useState(null);

  React.useEffect(() => {
    ask = () => new Promise((resolve) => setPending(() => resolve));
    return () => { ask = null; };
  }, []);

  if (!pending) return <></>;
  const answer = (value) => {
    pending(value);
    setPending(null);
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
            Rewrite the script?
          </Typography>
          <Typography sx={{ fontWeight: 400, fontSize: '14px', lineHeight: '21px' }}>
            Layers, links or ports were added or removed. Changes like these can't be written into
            your script line by line yet, so the whole script would be rewritten from the diagram.
          </Typography>
          <Typography sx={{ fontWeight: 400, fontSize: '14px', lineHeight: '21px' }}>
            Anything the diagram doesn't show would be lost: link weights, comments, the script's
            own variables and helper code. Make a copy of the file first if you want to keep it.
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
            Rewrite the script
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
