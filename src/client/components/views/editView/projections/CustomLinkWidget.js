import * as React from 'react';
import { DefaultLinkWidget } from '@projectstorm/react-diagrams';
import {
  projectionLink,
  projectionLinkArrow,
} from '../../../../assets/styles/variables';
import ModelSingleton from '../../../../model/ModelSingleton';
import {
  getEdgePoint,
  getSelfLoop,
  updateLinkPoints,
} from '../../../../services/clippingService';
import { CallbackTypes } from '@metacell/meta-diagram';

/**
 * CustomLinkArrowWidget is a functional React component that renders a custom arrow for the link.
 *
 * @param {object} props - The properties for the CustomLinkArrowWidget component.
 * @param {object} props.point - The current point of the arrow.
 * @param {object} props.previousPoint - The previous point of the arrow.
 * @returns {JSX.Element} The CustomLinkArrowWidget component.
 */
const CustomLinkArrowWidget = (props) => {
  const { point, previousPoint, isSelected } = props;
  const POINTS_LENGTH = 6;

  const angle =
    90 +
    (Math.atan2(
      point.getY() - previousPoint.getY(),
      point.getX() - previousPoint.getX()
    ) *
      180) /
      Math.PI;

  if (isSelected) {
    return (
      <g
        className="arrow"
        transform={'translate(' + point.getX() + ', ' + point.getY() + ')'}
      >
        <g style={{ transform: 'rotate(' + angle + 'deg)' }}>
          <g transform={'translate(0, 0)'}>
            <polyline
              points={`${POINTS_LENGTH * -2},${POINTS_LENGTH * 2} 0,0 ${
                POINTS_LENGTH * 2
              },${POINTS_LENGTH * 2}`}
              {...projectionLinkArrow}
              data-id={point.getID()}
              data-linkid={point.getLink().getID()}
              style={{stroke: 'red', strokeWidth: 5}}
            />
          </g>
        </g>
      </g>
    );
  }

  return (
    <g
      className="arrow"
      transform={'translate(' + point.getX() + ', ' + point.getY() + ')'}
    >
      <g style={{ transform: 'rotate(' + angle + 'deg)', zIndex: 999999 }}>
        <g transform={'translate(0, 0)'}>
          <polyline
            points={`${POINTS_LENGTH * -2},${POINTS_LENGTH * 2} 0,0 ${
              POINTS_LENGTH * 2
            },${POINTS_LENGTH * 2}`}
            {...projectionLinkArrow}
            data-id={point.getID()}
            data-linkid={point.getLink().getID()}
          />
        </g>
      </g>
    </g>
  );
};

/**
 * CustomLink is a React component that renders a custom link path.
 */

class CustomLink extends React.Component {
  constructor(props) {
    super(props);

    this.path = React.createRef();
  }

  componentDidMount() {
    this.mounted = true;
  }

  componentWillUnmount() {
    this.mounted = false;
  }

  shouldComponentUpdate() {
    return true;
  }

  render() {
    if (this.props.link.isSelected()) {
      return (
        <g>
          <path
            d={this.props.path}
            className="link-hover-strip"
            data-sender={this.props.link.getSourcePort()?.getParent()?.getID()}
            data-receiver={this.props.link.getTargetPort()?.getParent()?.getID()}
            data-linkid={this.props.link.getID()}
            stroke="transparent"
            strokeWidth={12}
            fill="none"
            style={{ pointerEvents: 'stroke' }}
          />
          <path
            ref={this.path}
            {...projectionLink}
            d={this.props.path}
            data-linkid={this.props.link.getID()}
            style={{
              fill: 'none',
              pointerEvents: 'auto',
              overflow: 'visible',
              stroke: 'red',
              strokeWidth: 5
            }}
          />
        </g>
      );
    }
    return (
      <g>
        <path
          d={this.props.path}
          className="link-hover-strip"
          data-sender={this.props.link.getSourcePort()?.getParent()?.getID()}
          data-receiver={this.props.link.getTargetPort()?.getParent()?.getID()}
          data-linkid={this.props.link.getID()}
          stroke="transparent"
          strokeWidth={12}
          fill="none"
          style={{ pointerEvents: 'stroke' }}
        />
        <path
          ref={this.path}
          {...projectionLink}
          d={this.props.path}
          data-linkid={this.props.link.getID()}
          style={{fill: 'none', pointerEvents: 'auto', overflow: 'visible'}}
        />
      </g>
    );
  }
}

/**
 * CustomLinkWidget is a React component that extends DefaultLinkWidget.
 * It renders a custom link with arrows
 */
export class CustomLinkWidget extends DefaultLinkWidget {
  constructor(props) {
    super(props);
    this.listeners = {};
    this.prevSourcePath = null;
    this.prevTargetPath = null;
    this.registerParentsListener = this.registerParentsListener.bind(this);
    this.registerListenerAux = this.registerListenerAux.bind(this);
    this.unregisterListener = this.unregisterListener.bind(this);
  }

  // Whether the link still has its source layer: a link whose layer was removed (e.g. deleted)
  // can still be drawn once before it goes, and used to throw, blanking the whole window.
  hasSource() {
    return !!this.props.link.getSourcePort()?.getParent();
  }

  componentDidMount() {
    super.componentDidMount();
    if (!this.hasSource()) return;
    this.registerParentsListener();
    this.forceUpdate(); // Used so that the clipPath is updated after the component is mounted
  }

  componentDidUpdate(prevProps, prevState, snapshot) {
    super.componentDidUpdate();
    if (!this.hasSource()) return;
    const sourcePath = this.getListenerID(
      this.props.link.getSourcePort().getParent()
    );
    let targetPath;
    let targetParent;
    if (this.props.link.getTargetPort()) {
      targetParent = this.props.link.getTargetPort().getParent()
      targetPath  = this.getListenerID(
        targetParent
      );
    }
    this.updateListener(
      sourcePath,
      this.prevSourcePath,
      this.props.link.getSourcePort().getParent()
    );
    this.updateListener(
      targetPath,
      this.prevTargetPath,
      targetParent
    );
    this.updatePrevProps(sourcePath, targetPath);
  }

  updateListener(path, prevPath, node) {
    if (prevPath !== path && prevPath !== null) {
      const parentNode = this.getNodeParent(node);
      this.unregisterListener(prevPath);
      if (parentNode) {
        this.registerListenerAux(path, parentNode);
      }
    }
  }

  componentWillUnmount() {
    Object.keys(this.listeners).forEach((key) => {
      this.listeners[key].deregister();
    });
  }

  /**
   * Generates a custom arrow for the link.
   *
   * @param {object} point - The current point of the arrow.
   * @param {object} previousPoint - The previous point of the arrow.
   * @returns {JSX.Element} The CustomLinkArrowWidget component.
   */
  generateArrow(point, previousPoint) {
    return (
      <CustomLinkArrowWidget
        point={point}
        key={point.getID()}
        previousPoint={previousPoint}
        isSelected={this.props.link.isSelected()}
        color={this.props.link.getOptions().color}
        colorSelected={this.props.link.getOptions().selectedColor}
      />
    );
  }

  /**
   * Generates the path for the link line.
   *
   * @param {object} firstPoint - The first point of the path.
   * @param {object} lastPoint - The last point of the path.
   * @returns {string} The path for the link line.
   */

  generateLinePath(firstPoint, lastPoint) {
    let x = firstPoint.x - lastPoint.x;
    let y = firstPoint.y - lastPoint.y;
    let distance = Math.sqrt(x * x + y * y);
    const angle =
      (Math.atan2(lastPoint.y - firstPoint.y, lastPoint.x - firstPoint.x) *
        180) /
      Math.PI;
    let newX = Math.round(
      Math.cos((angle * Math.PI) / 180) * distance + firstPoint.x
    );
    let newY = Math.round(
      Math.sin((angle * Math.PI) / 180) * distance + firstPoint.y
    );
    return `M${firstPoint.x},${firstPoint.y} L ${newX},${newY}`;
  }

  /**
   * Registers listener for parent nodes.
   */
  registerParentsListener() {
    const sourceNode = this.props.link.getSourcePort().getParent();
    const sourceParentNode = this.getNodeParent(sourceNode);

    const targetNode = this.props.link.getTargetPort() ? this.props.link.getTargetPort().getParent() : null;
    let targetParentNode;
    if (targetNode) {
      targetParentNode = this.getNodeParent(targetNode);
    }

    if (sourceParentNode && targetParentNode) {
      this.registerListenerAux(
        this.getListenerID(sourceNode),
        sourceParentNode
      );
      this.registerListenerAux(
        this.getListenerID(targetNode),
        targetParentNode
      );
    }
  }

  /**
   * Registers a listener with the provided id and parent node.
   *
   * @param {string} id - The ID for the listener.
   * @param {object} parent - The parent node for the listener.
   */
  registerListenerAux(id, parent) {
    if (!parent) {
      // 'free' node can't be resized so we don't need to register it
      return;
    }
    this.listeners[id] = parent.registerListener({
      [CallbackTypes.NODE_RESIZED]: (_) => {
        this.forceUpdate();
      },
    });
  }

  /**
   * Gets the listener ID for the provided node.
   *
   * @param {object} node - The node for which to get the listener ID.
   * @returns {string} The listener ID.
   */
  getListenerID(node) {
    return node.getGraphPath().toString();
  }

  /**
   * Gets the parent node for the provided node.
   *
   * @param {object} node - The node for which to get the parent node.
   * @returns {object} The parent node.
   */
  getNodeParent(node) {
    return ModelSingleton.getInstance().getMetaGraph().getParent(node);
  }

  /**
   * Updates the previous properties for the source and target paths.
   *
   * @param {string} sourcePath - The source path.
   * @param {string} targetPath - The target path.
   */
  updatePrevProps(sourcePath, targetPath) {
    this.prevSourcePath = sourcePath;
    this.prevTargetPath = targetPath;
  }

  /**
   * Unregisters the listener for the provided ID.
   *
   * @param {string} id - The ID of the listener to unregister.
   */
  unregisterListener(id) {
    if (Object.keys(this.listeners).includes(id)) {
      this.listeners[id].deregister();
      delete this.listeners[id];
    }
  }

  /**
   * Checks if the source and target ports have the same parent.
   *
   * @returns {boolean} True if the ports have the same parent, otherwise false.
   */
  portsHaveSameParent() {
    const sourceNodePath = this.props.link
      .getSourcePort()
      .getParent()
      .getGraphPath();
    sourceNodePath.pop();

    const targetNodePath = this.props.link
    .getTargetPort() ? this.props.link
      .getTargetPort()
      .getParent()
      .getGraphPath() : [];
    targetNodePath.pop();

    return sourceNodePath.toString() === targetNodePath.toString();
  }

  shouldDrawArrow(isTargetPortVisible) {
    // we draw an arrow in all situations except when both source and target ports have the same parent
    // and the target port is fully hidden
    return !(this.portsHaveSameParent() && isTargetPortVisible);
  }

  /**

     Renders the CustomLinkWidget component.
     @returns {JSX.Element} The rendered CustomLinkWidget component.
     */

  render() {
    const { link } = this.props;
    if (!this.hasSource()) return null;

    // only draw the link when we have reported positions
    if (link.getSourcePort() && !link.getSourcePort().reportedPosition) {
      return null;
    }
    if (link.getTargetPort() && !link.getTargetPort().reportedPosition) {
      return null;
    }

    const sourcePort = link.getSourcePort();
    const targetPort = link.getTargetPort();

    // A link from a node to itself, e.g. a recurrent layer's recurrent projection: draw it as a
    // loop on the node (both ends would otherwise be the same point, with no direction).
    if (targetPort && sourcePort.getParent() === targetPort.getParent() && !sourcePort.getParent().isExpanded) {
      const { path, tip, beforeTip } = getSelfLoop(sourcePort.getCenter(), 160 / 2, link);
      return (
        <g id={link.getID()} data-default-link-test={link.getOptions().testName}>
          <CustomLink key={`self_loop_${link.getID()}`} path={path} {...this.props} />
          {this.generateArrow(tip, beforeTip)}
        </g>
      );
    }

    const points = [...link.getPoints()];
    if (!sourcePort.getParent().isExpanded) {
      // fixme: the generic commented code below is not working properly, we are using a constant for now
      //const radius = sourcePort.getParent().getBoundingBox().getWidth() / 2
      const radius = 160 / 2;

      points[0] = getEdgePoint(
        sourcePort ? sourcePort.getCenter() : points[0].getPosition(),
        targetPort ? targetPort.getCenter() : points[1].getPosition(),
        radius,
        link
      );

      if (targetPort &&!targetPort.getParent().isExpanded) {
        // fixme: the generic commented code below is not working properly, we are using a constant for now
        //const radius = targetPort.getParent().getBoundingBox().getWidth() / 2
        const radius = 160 / 2;
        points[1] = getEdgePoint(
          targetPort.getCenter(),
          sourcePort.getCenter(),
          radius,
          link
        );
      }
    }

    updateLinkPoints(sourcePort.getParent(), points[0]);
    let isTargetPortVisible;

    if (targetPort) {
      isTargetPortVisible =  updateLinkPoints(
        targetPort?.getParent(),
        points[1]
      );
    }


    const paths = [];
    this.refPaths = [];

    //draw the multiple anchors and complex line instead
    for (let j = 0; j < points.length - 1; j++) {
      paths.push(
        <CustomLink
          key={`link_from_${points[j].getID()}_to_${points[j + 1].getID()}`}
          path={this.generateLinePath(
            { x: points[j].getX(), y: points[j].getY()},
            { x: points[j + 1].getX(), y: points[j + 1].getY()}
          )}
          {...this.props}
        />
      );
    }

    if (this.shouldDrawArrow(isTargetPortVisible)) {
      paths.push(
        this.generateArrow(points[points.length - 1], points[points.length - 2])
      );
    }

    return (
      <g id={link.getID()} data-default-link-test={link.getOptions().testName}>
        {paths}
      </g>
    );
  }
}

/**
 * CustomLinkAdapter is a React component that serves as an adapter for the CustomLinkWidget component.
 */
class CustomLinkAdapter extends React.Component {
  render() {
    const { model, engine } = this.props;
    /**
     * Renders the CustomLinkWidget component with the provided model and engine.
     *
     * @returns {JSX.Element} The CustomLinkWidget component.
     */
    return <CustomLinkWidget link={model} diagramEngine={engine} />;
  }
}

// @ts-ignore
export default CustomLinkAdapter;
