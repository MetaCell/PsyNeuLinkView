import { useSelector } from 'react-redux';
import { Box, Drawer, Typography } from '@mui/material';
import { updateStates } from '../../../../../constants';
import InstancesTreeView from './TreeView/InstanceTreeView';


const sidebarOpened = true;

export const Sidebar = (props) => {
  const updateState = useSelector(state => state.general.updateState);
  const modelTree = useSelector(state => state.general.modelTree);

  const heading = (
    <Box px={2} paddingY={1.5}>
      <Typography fontSize={14} fontWeight={500}>
        Model Hierarchy
      </Typography>
    </Box>
  );

  const renderContent = () => {
    if (modelTree !== undefined && modelTree.length > 0 && updateState === updateStates.UPDATE_DONE) {
      return (
        <>
          {heading}
          <InstancesTreeView datasets={modelTree} />
        </>
      );
    } else {
      // Same heading and padding as when there is a model, so the panel looks the same.
      return (
        <>
          {heading}
          <Box px={2}>
            <Typography className="no-instance" fontSize={13} color="text.secondary">
              {'No model yet. Open one with File\u00a0>\u00a0Open\u00a0model, or drag a layer onto the canvas.'}
            </Typography>
          </Box>
        </>
      );
    }
  };
  return (
    <Drawer
      anchor="right"
      variant="persistent"
      open={sidebarOpened}
      PaperProps={{
        sx: {
          width: '250px',
          padding: 0,
          borderRadius: 0,
          backgroundColor: 'white',
          zIndex: 1301,
        },
      }}
    >
      {renderContent()}
    </Drawer>
  );
};
