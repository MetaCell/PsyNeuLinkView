import React from "react";
import { Rnd } from "react-rnd";
import { useSelector } from "react-redux";
import { Box, LinearProgress, Paper, Typography } from "@mui/material";
const appStates = require("../../../nodeConstants").appStates;

export const Spinner = ({ getMenuItems }) => {
  const spinnerEnabled = useSelector((state) => state.general.spinnerEnabled);
  const serverStatus = useSelector((state) => state.general.serverStatus);
  // Until the Python backend reports in, say what is happening: starting it can take a while,
  // especially on the first launch.
  const starting = serverStatus !== appStates.SERVER_STARTED;

  return spinnerEnabled ? (
    <Rnd
      size={{ width: "100%", height: "100%" }}
      position={{ x: 0, y: 0 }}
      disableDragging={true}
      enableResizing={false}
      style={{ zIndex: 99999 }}
    >
      <Paper
        id="pnl-wall"
        open={true}
        sx={{
          position: "absolute",
          top: 0,
          left: 0,
          width: "calc(100VW)",
          maxWidth: "calc(100VW)",
          height: "calc(100Vh)",
          border: "0px transparent",
          background: "rgba(0, 0, 0, 0.5)",
          zIndex: 1000000,
        }}
      >
        <Box
          sx={{ position: "absolute", top: "50%", left: "25%", width: "50%", textAlign: "center" }}
        >
          <LinearProgress />
          {starting ? (
            <>
              <Typography sx={{ mt: 2, color: "#fff", fontWeight: 500 }}>
                Starting PsyNeuLink…
              </Typography>
              <Typography variant="body2" sx={{ mt: 0.5, color: "rgba(255, 255, 255, 0.8)" }}>
                The first time the viewer is opened this can take a few minutes; after that, about half a minute.
              </Typography>
            </>
          ) : (
            <Typography sx={{ mt: 2, color: "#fff" }}>Loading…</Typography>
          )}
        </Box>
      </Paper>
    </Rnd>
  ) : (
    <></>
  );
};
