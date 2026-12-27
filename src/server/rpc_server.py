print("### backend: Python started, loading PsyNeuLink", flush=True)
# Before the other imports: loading PsyNeuLink is slow, and the viewer can be force-quit meanwhile.
from exit_with_app import exit_with_app
exit_with_app()
from concurrent import futures
from queue import Queue
from xml.etree.cElementTree import fromstring
import os
import sys
import grpc
import json
import threading
import traceback
import utils as utils
import api.psnl_api as psnl_api
import stubs.psyneulink_pb2 as pnlv_pb2
import stubs.psyneulink_pb2_grpc as pnlv_pb2_grpc
import socket
import subprocess


my_env = os.environ
sys.path.append(os.getenv('PATH'))
pnls_utils = utils.PNLUtils()


def errorHandler(func):
    def innerFunc(*args, **kwargs):
        try:
            return func(*args, **kwargs)
        except Exception as e:
            tb = traceback.format_exc()
            pnls_utils.logError(str(e))
            pnls_utils.logError(tb)
            context = next((arg for arg in args if isinstance(arg, grpc.ServicerContext)), None)
            if context is not None:
                context.set_code(grpc.StatusCode.INTERNAL)
                context.set_details(str(e))
            else:
                context = grpc.ServicerContext()
                context.set_code(grpc.StatusCode.INTERNAL)
                context.set_details(str(e))
            return pnlv_pb2.Response()
    return innerFunc


class PNLVServer(pnlv_pb2_grpc.ServeGraphServicer):
    def __init__(self):
        super().__init__()
        self.token = None
        self._graph = None
        self._graph_json = None
        self._graph_queue = Queue()
        self.pnls_utils = utils.PNLUtils()
        self._graph_lock = threading.Lock()
        self.modelHandler = psnl_api.APIHandler()

    @errorHandler
    def LoadModel(self, request=None, context=None):
        self.modelHandler = psnl_api.APIHandler()
        model = self.modelHandler.loadScript(request.path)
        graphModel = pnlv_pb2.GraphJson(modelJson=json.dumps(model, indent = 4))
        return graphModel

    @errorHandler
    def PNLApi(self, request=None, context=None):
        response = self.modelHandler.pnlAPIcall(request.genericJson)
        return pnlv_pb2.PNLJson(genericJson=json.dumps(response, indent = 4))

    @errorHandler
    def UpdateModel(self, request=None, context=None):
        model = json.loads(request.modelJson)
        if self.modelHandler.updateModel(model):
            return pnlv_pb2.Response(response=1, message="Model updated successfully")
        else:
            return pnlv_pb2.Response(response=2, message="Model update failed")

    @errorHandler
    def RunModel(self, request=None, context=None):
        results = self.modelHandler.runModel(request.inputData)
        if results:
            return pnlv_pb2.Response(response=1, message=json.dumps(results, indent = 4))
        else:
            return pnlv_pb2.Response(response=2, message="Model run failed")

    @errorHandler
    def SaveModel(self, request=None, context=None):
        model = json.loads(json.loads(request.modelJson))
        path = request.path
        if self.modelHandler.saveModel(path, model):
            return pnlv_pb2.Response(response=1, message="Model saved successfully")
        else:
            return pnlv_pb2.Response(response=2, message="Model run failed")

    @errorHandler
    def StopServer(self, request=None, context=None):
        server.stop(0)
        return pnlv_pb2.Response(response=1, message="Server stopped successfully")


PORT = 50051


def server_answers(port):
    """True if something already accepts connections on the port, e.g. another copy of the viewer."""
    for family, address in ((socket.AF_INET, "127.0.0.1"), (socket.AF_INET6, "::1")):
        try:
            with socket.socket(family, socket.SOCK_STREAM) as s:
                s.settimeout(2)
                # A connection from the port to itself (possible on Linux) isn't a server.
                if s.connect_ex((address, port)) == 0 and s.getsockname()[1] != port:
                    return True
        except OSError:
            pass
    return False


def report_port_users(port):
    """Print the sockets using the port and their processes, for the viewer's log."""
    if sys.platform == "win32":
        commands = [["netstat", "-ano"]]
    else:
        # Full paths: /usr/sbin isn't always on PATH, and a conda env may bring other versions.
        # lsof names the processes; netstat also lists closed connections no process owns.
        commands = [["/usr/sbin/lsof", "-nP", "-iTCP:%d" % port], ["/usr/sbin/netstat", "-an"]]
    print("Sockets using port %d:" % port)
    for command in commands:
        try:
            lines = subprocess.run(command, capture_output=True, text=True, timeout=10).stdout.splitlines()
            print("\n".join(["$ " + " ".join(command)] + [l for l in lines if str(port) in l]))
        except Exception as e:
            print("%s failed: %s" % (command[0], e))


def startServer():
    global server
    server= grpc.server(futures.ThreadPoolExecutor(
                            max_workers=5,
                        ),
        options=(
            ('grpc.keepalive_time_ms', 10000),
            ('grpc.keepalive_timeout_ms', 5000),
            ('grpc.keepalive_permit_without_calls', True),
            ('grpc.http2.max_pings_without_data', 0),
            ('grpc.http2.min_time_between_pings_ms', 10000),
            ('grpc.http2.min_ping_interval_without_data_ms', 5000),
            # gRPC turns SO_REUSEPORT on by default, which lets a second server bind the same port
            # without any error. Off, binding fails if another server already listens on it.
            ('grpc.so_reuseport', 0),
        )
    )

    # Progress for the viewer's log (~/psyneulinkviewer.log), which notes when each line arrives.
    print("### backend: PsyNeuLink loaded, computing the initial values", flush=True)
    pnlv_pb2_grpc.add_ServeGraphServicer_to_server(PNLVServer(), server)
    print("### backend: initial values computed", flush=True)
    # Another server on the port, e.g. another copy of the viewer? Ask the port rather than
    # trying to bind it ourselves: a bind without SO_REUSEADDR also fails when the port is merely
    # the local end of some other connection (macOS hands out ports for outgoing connections in
    # order, 50051 included) or a recently closed one, while nothing listens there.
    if server_answers(PORT):
        print("Port is already in use")
        report_port_users(PORT)
        exit()
    try:
        bound = server.add_insecure_port('[::]:%d' % PORT)
    except RuntimeError:
        bound = 0
    if not bound:
        print("Port is already in use")
        report_port_users(PORT)
        exit()
    server.start()
    print("### backend: listening on port 50051", flush=True)
    os.system('echo "### PsyNeuLinkViewer Server UP ###"')
    server.wait_for_termination()


if __name__ == '__main__':
    startServer()
