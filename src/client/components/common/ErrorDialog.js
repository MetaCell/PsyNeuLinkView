import React, { useState } from "react";
import { Rnd } from "react-rnd";
import { ModalsLayout } from "./ModalsLayout";
import vars from "../../assets/styles/variables";
import { useDispatch, useSelector } from "react-redux";
import { Button, Typography, Stack, Box } from "@mui/material";
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import { setShowErrorDialog } from "../../redux/actions/general";
import { CANT_REWRITE } from "../../../constants";

const {
  lightBlack,
  buttonBorder,
  listItemActiveBg,
  nodeRedTextColor,
  nodeRedBackgroundColor,
} = vars;

const CODE_FONT = 'Menlo, Monaco, Consolas, "Courier New", monospace';

/**
 * The backend couldn't rewrite the script for a change (see parser.rewrite): its message is
 * CANT_REWRITE followed by JSON, {reason, instead}. null for any other error.
 */
export function cantRewrite(message) {
  const value = typeof message === 'string' ? message : '';
  const at = value.indexOf(CANT_REWRITE);
  if (at < 0) return null;
  try {
    const parsed = JSON.parse(value.slice(at + CANT_REWRITE.length).trim());
    return { reason: String(parsed.reason || ''), instead: Array.isArray(parsed.instead) ? parsed.instead : [] };
  } catch (e) {
    return null;
  }
}

const text = { fontWeight: 400, fontSize: '14px', lineHeight: '21px', color: lightBlack };
const code = {
  fontFamily: CODE_FONT,
  fontSize: '12px',
  lineHeight: '18px',
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
};

// The technical details (PsyNeuLink's error, the stack trace): hidden until asked for.
const Details = ({ children }) => {
  const [open, setOpen] = useState(false);
  return (
    <Box>
      <Button
        className="error-dialog-details-toggle"
        size="small"
        disableRipple
        onClick={() => setOpen(!open)}
        startIcon={<ExpandMoreRoundedIcon sx={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 150ms' }} />}
        sx={{ p: 0, minWidth: 0, color: nodeRedTextColor, fontFamily: CODE_FONT, fontSize: '12px', textTransform: 'none',
              '&:hover': { background: 'none', textDecoration: 'underline' } }}
      >
        {open ? 'Hide error details' : 'Show error details'}
      </Button>
      {open && (
        <Box className="error-dialog-details" sx={{
          mt: 1,
          maxHeight: '220px',
          overflowY: 'auto',
          border: '2px solid',
          borderColor: nodeRedBackgroundColor,
          borderRadius: '2px',
          padding: '8px',
          color: nodeRedTextColor,
          ...code,
        }}>
          {children}
        </Box>
      )}
    </Box>
  );
};

export const ErrorDialog = ({ hasClosingIcon = true, hasClosingButton = true }) => {
  const dispatch = useDispatch();
  const errorTitle = useSelector((state) => state.general.errorTitle);
  const errorMessage = useSelector((state) => state.general.errorMessage);
  const spinnerEnabled = useSelector((state) => state.general.spinnerEnabled);
  const showErrorDialog = useSelector(
    (state) => state.general.showErrorDialog
  );

  const onCloseModal = () => {
    dispatch(setShowErrorDialog(false));
  };

  const refused = cantRewrite(errorTitle);
  // Every other error the backend raises reaches the app as gRPC's "13 INTERNAL: <message>" (see
  // rpc_server.py); some messages start with "Error: " too. Shown as "Internal Error: <message>".
  // Other gRPC statuses (e.g. "14 UNAVAILABLE": the backend can't be reached) are left as they are.
  const heading = refused ? "Can't save this change to your script"
    : typeof errorTitle === 'string' ? errorTitle.replace(/^13 INTERNAL: (Error: )?/, 'Internal Error: ') : errorTitle;

  return showErrorDialog && spinnerEnabled === false ? (
    <Rnd
      size={{ width: "100%", height: "100%" }}
      position={{ x: 0, y: 0 }}
      disableDragging={true}
      enableResizing={false}
      style={{ zIndex: 1305 }}
    >
      <ModalsLayout hasClosingIcon={hasClosingIcon} onCloseModal={onCloseModal}>
        {/* Everything above the Close button scrolls if it doesn't fit: never cut off. */}
        <Stack spacing={2} mb={3} sx={{ flex: 1, minHeight: 0, overflowY: 'auto', pr: 1 }}>
          <Typography
            className="error-dialog-title"
            sx={{
              fontSize: '1.25rem',
              fontWeight: 600,
              color: lightBlack,
              lineHeight: 1.4,
              overflowWrap: 'anywhere',
              flexShrink: 0,
            }}
          >
            {heading}
          </Typography>

          {refused && (
            <Stack spacing={1.5} className="error-dialog-explanation">
              <Typography sx={text}>
                This change means PsyNeuLink has to rewrite your whole script, and it can't for this
                model: some of its parts can't yet be turned back into code by PsyNeuLink (such as
                custom functions, or learning). Your file is unchanged.
              </Typography>
              <Box>
                <Typography sx={{ ...text, fontWeight: 600 }}>What you can do:</Typography>
                <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
                  <li><Typography sx={text}>Undo it: reopen the file.</Typography></li>
                  <li>
                    <Typography sx={text}>
                      {refused.instead.length
                        ? 'Or make the change in the script yourself, then reopen it, e.g.:'
                        : 'Or make the change in the script yourself, then reopen it.'}
                    </Typography>
                    {refused.instead.length > 0 && (
                      <Box className="error-dialog-code" sx={{ mt: 0.5, p: 1, borderRadius: '4px', background: '#F4F4F4', color: lightBlack, ...code }}>
                        {refused.instead.join('\n')}
                      </Box>
                    )}
                  </li>
                </Box>
              </Box>
              <Typography sx={text}>Changed values and added layers or links still save as usual.</Typography>
            </Stack>
          )}

          <Details>
            {refused ? `${refused.reason}\n\n${errorMessage || ''}` : errorMessage}
          </Details>
        </Stack>

        {
          hasClosingButton &&
          <Stack spacing={1}>
            <Button
              variant="contained"
              size="small"
              disableRipple
              sx={{
                width: '100%',
                height: '2.5rem',
                boxShadow: 'none',
                backgroundColor: listItemActiveBg,
                border: buttonBorder
              }}
              onClick={onCloseModal}
            >
              Close
            </Button>
          </Stack>
        }
      </ModalsLayout>
    </Rnd>
  ) : (
    <></>
  )
}
