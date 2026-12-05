"""Put two trained wake word models in ONE onnx file that averages their scores (same input "mel", same output "p").

  python3 tools/wakeword/ensemble.py <a.onnx> <b.onnx> <out.onnx>

The app's engine (src/main/wakeEngine.ts) needs no change: it still sees one model, one score per 80 ms step.
Why: two nets trained on different data make different mistakes; their mean separates "Milo" from ordinary talk
better than either alone (Dec 4 2026: m4 + m5, see NOTES.md). Both nets are ours (train.py), so is the sum.
"""

import sys

import numpy as np
import onnx
from onnx import compose, helper, TensorProto


def main():
    a_path, b_path, out = sys.argv[1:4]
    a = compose.add_prefix(onnx.load(a_path), "a_")
    b = compose.add_prefix(onnx.load(b_path), "b_")
    nodes = []
    # both nets read the shared input
    nodes.append(helper.make_node("Identity", ["mel"], ["a_mel"]))
    nodes.append(helper.make_node("Identity", ["mel"], ["b_mel"]))
    nodes += list(a.graph.node) + list(b.graph.node)
    nodes.append(helper.make_node("Add", ["a_p", "b_p"], ["sum_p"]))
    nodes.append(helper.make_node("Mul", ["sum_p", "half"], ["p"]))
    half = helper.make_tensor("half", TensorProto.FLOAT, [], [0.5])
    mel_in = onnx.ValueInfoProto()
    mel_in.CopyFrom(onnx.load(a_path).graph.input[0])
    p_out = onnx.ValueInfoProto()
    p_out.CopyFrom(onnx.load(a_path).graph.output[0])
    g = helper.make_graph(nodes, "milo_wake_ensemble", [mel_in], [p_out], initializer=list(a.graph.initializer) + list(b.graph.initializer) + [half])
    m = helper.make_model(g, opset_imports=a.opset_import, producer_name="milo tools/wakeword/ensemble.py")
    m.ir_version = onnx.load(a_path).ir_version
    onnx.checker.check_model(m)
    onnx.save(m, out)
    # check: the file's score is the mean of the two
    import onnxruntime as ort

    x = np.random.default_rng(0).normal(-4, 2, (8, 100, 40)).astype(np.float32)
    run = lambda p: ort.InferenceSession(p, providers=["CPUExecutionProvider"]).run(None, {"mel": x})[0]
    want = (run(a_path) + run(b_path)) / 2
    got = run(out)
    assert np.allclose(want, got, atol=1e-6), (want, got)
    print("wrote", out, "max diff", float(np.abs(want - got).max()))


if __name__ == "__main__":
    main()
