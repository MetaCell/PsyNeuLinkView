import {
  CircleIcon,
  FolderIcon,
  HandIcon,
  MoveToolIcon,
  ProjectionIcon,
} from './icons';
import { onNodeDrop } from './dropCallback';
import { DefaultSidebarNodeTypes } from '@metacell/meta-diagram';
import { PNLMechanisms, PNLClasses } from '../../../../../constants';
import { getIconFromType } from '../mechanisms/shared/helper';
import { insertSpaces } from '../utils';

// Never constructed directly, per PsyNeuLink's docs: ModulatoryMechanism_Base is abstract,
// every Composition creates its own CompositionInterfaceMechanisms, and
// DefaultProcessingMechanism_Base is internal (not even exported by psyneulink). They still
// display when a loaded script contains them; they just can't be added from the sidebar.
const NOT_CREATABLE = [
  PNLMechanisms.MECHANISM,
  PNLMechanisms.MODULATORY_MECH,
  PNLMechanisms.COMPOSITION_MECH,
  PNLMechanisms.DEFAULT_PROCESSING_MECH,
];

// Can be created in PsyNeuLink, but only work once wired to what they learn from or control,
// which the viewer can't set up yet (see #185 for learning). Shown greyed out, not draggable.
const NOT_AVAILABLE_YET = [
  PNLMechanisms.LEARNING_MECH,
  PNLMechanisms.AUTO_LEARNING_MECH,
  PNLMechanisms.KOHONEN_LEARNING_MECH,
  PNLMechanisms.CTRL_MECH,
  PNLMechanisms.GATING_MECH,
  PNLMechanisms.AGT_CTRL_MECH,
  PNLMechanisms.OPT_CTRL_MECH,
  PNLMechanisms.LC_CTRL_MECH,
  // PsyNeuLink can't construct it (0.15.3 and 0.21.1): KohonenMechanism.__init__ passes
  // params=params to its parent without having a params argument, so it raises a NameError.
  PNLMechanisms.KOHONEN_MECH,
];

// The order of the layer-type menu: types that can be added first, then the ones not available
// yet, each grouped by PsyNeuLink family (from psyneulink's own package layout: processing,
// its transfer / integrator / objective sub-families, and modulatory learning and control).
// The menu can't show headings, so each icon's tooltip names its group.
const GROUPS = [
  ['Processing', [PNLMechanisms.TRANSFER_MECH, PNLMechanisms.PROCESSING_MECH, PNLMechanisms.INTEGRATOR_MECH]],
  ['Transfer', [PNLMechanisms.RECURRENT_TRANSFER_MECH, PNLMechanisms.KWTA_MECH, PNLMechanisms.LCA_MECH,
    PNLMechanisms.CONTRASTIVE_MECH, PNLMechanisms.KOHONEN_MECH]],
  ['Integrator', [PNLMechanisms.DDM, PNLMechanisms.EPISODIC_MECH]],
  ['Objective', [PNLMechanisms.OBJ_MECH, PNLMechanisms.COMPARATOR_MECH, PNLMechanisms.PREDICTION_ERROR_MECH]],
  ['Learning', [PNLMechanisms.LEARNING_MECH, PNLMechanisms.AUTO_LEARNING_MECH, PNLMechanisms.KOHONEN_LEARNING_MECH]],
  ['Control', [PNLMechanisms.CTRL_MECH, PNLMechanisms.OPT_CTRL_MECH, PNLMechanisms.AGT_CTRL_MECH,
    PNLMechanisms.LC_CTRL_MECH, PNLMechanisms.GATING_MECH]],
];

const toNode = ([group, value]) => {
  const available = !NOT_AVAILABLE_YET.includes(value);
  const icon = getIconFromType(value);
  return {
    id: value,
    type: value,
    // Shown as the icon's tooltip, e.g. "Integrator · DDM".
    name: `${group} · ${insertSpaces(value)}${available ? '' : ' (not available yet)'}`,
    // data-node-type lets tests find a type's icon by name.
    icon: (
      <span data-node-type={value} style={{ display: 'inline-flex', opacity: available ? 1 : 0.35 }}>
        {icon}
      </span>
    ),
    draggable: available,
    onNodeDrop: available ? onNodeDrop : undefined,
  };
};

const grouped = GROUPS.flatMap(([group, types]) => types.map((type) => [group, type]));
// Any type missing from GROUPS still shows, at the end, so a new one isn't silently lost.
const ungrouped = Object.values(PNLMechanisms)
  .filter((value) => !NOT_CREATABLE.includes(value) && !grouped.some(([, type]) => type === value))
  .map((value) => ['Other', value]);
const all = [...grouped, ...ungrouped];
const isAvailable = ([, type]) => !NOT_AVAILABLE_YET.includes(type);
const nodes = [...all.filter(isAvailable), ...all.filter((entry) => !isAvailable(entry))].map(toNode);

export const leftSideBarNodes = [
  {
    id: DefaultSidebarNodeTypes.SELECT,
    type: 'selectFunction',
    name: 'Select functionality',
    icon: <MoveToolIcon />,
    draggable: false,
    preCallback: (event, node) => {
      console.log(event, node, 'selectFunction');
      // return true;
    },
    // onNodeDrop,
  },

  {
    id: DefaultSidebarNodeTypes.PANNING,
    type: 'panningFunction',
    name: 'Panning functionality',
    icon: <HandIcon />,
    preCallback: (event, node) => {
      console.log(event, node, 'panningFunction');

      // return true; // return false to prevent the default behaviour.
    },
    postCallback: (event, node) => {
      // return true; // return false to prevent the default behaviour.
    },
    draggable: false,
    // onNodeDrop,
  },
  {
    id: 'childrenNodes',
    type: 'childrenNodes',
    name: 'Nodes',
    icon: <CircleIcon />,
    children: nodes,
    divider: true,
    draggable: false,
    css: {
      height: 128,
      borderRadius: '0 0.5rem 0.5rem 0',
      width: '2.75rem',
      margin: '0.25rem 0.25rem 0.25rem -0.5rem !important',
    },
    preCallback: (event, node) => {
      return true; // return false to prevent the default behaviour.
    },
    postCallback: (event, node) => {
      return true; // return false to prevent the default behaviour.
    },
  },
  {
    id: DefaultSidebarNodeTypes.CREATE_LINK,
    type: PNLClasses.PROJECTION,
    name: 'Create a projection',
    icon: <ProjectionIcon />,
    draggable: false,
    onNodeDrop,
  },
  {
    id: 'newComposition',
    type: PNLClasses.COMPOSITION,
    name: 'Create a composition',
    icon: <FolderIcon />,
    draggable: true,
    onNodeDrop,
  },
];
