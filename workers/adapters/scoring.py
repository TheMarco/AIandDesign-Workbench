"""Complete conditional likelihoods for the rubric's explicit answer labels."""
import math
from ._common import local_dir

def run(job, send):
    import mlx.core as mx
    from mlx_lm import load
    opts = job["options"]
    labels = opts["choices"]
    if len(labels) < 2 or len(labels) > 26 or len(set(labels)) != len(labels):
        raise ValueError("Candidate scoring requires 2–26 unique options")
    missing = local_dir(job["modelPath"], minimum=("config.json", "tokenizer.json"))
    if missing:
        raise ValueError(", ".join(missing))
    model, tokenizer = load(job["modelPath"], trust_remote_code=False)
    letters = [chr(65 + i) for i in range(len(labels))]
    choices = "\n".join(f"{letter}: {label}" for letter, label in zip(letters, labels))
    messages = [{"role":"system","content":opts["question"]+"\nRespond with one letter.\n"+choices},
                {"role":"user","content":job["prompt"]}]
    prefix = tokenizer.apply_chat_template(messages, add_generation_prompt=True, enable_thinking=False)
    tokens = [tokenizer.encode(letter, add_special_tokens=False) for letter in letters]
    if any(len(ids)!=1 or tokenizer.decode(ids)!=letter for ids,letter in zip(tokens,letters)):
        raise ValueError("This tokenizer cannot represent every answer label as a distinct single token")
    ids = [ids[0] for ids in tokens]
    if len(set(ids)) != len(ids):
        raise ValueError("Answer labels overlap in this tokenizer")
    if len(prefix) + 1 > min(8192, opts["context"]):
        raise ValueError("Complete decision state exceeds the configured context")
    send("phase", phase="Scoring all options")
    logits = model(mx.array([prefix]))[0,-1,:].astype(mx.float32)
    values = mx.softmax(logits[mx.array(ids)]).tolist()
    if any(not math.isfinite(v) or v < 0 for v in values) or abs(sum(values)-1) > .001:
        raise ValueError("Invalid complete candidate distribution")
    return {"value": labels[values.index(max(values))],"distribution":dict(zip(labels, values)),
            "labelTokenIds":ids,"inputTokens":len(prefix),"method":"candidate",
            "probabilitySource":"conditional single-token likelihood","calibration":None}
