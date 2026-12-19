#!/usr/bin/env python3
import json
import os
import sys
import time


def send(message):
    print(json.dumps(message, separators=(",", ":")), flush=True)


def complete_turn(turn_id, content="Mock Codex response", status="completed"):
    send(
        {
            "method": "item/agentMessage/delta",
            "params": {
                "threadId": "thread-mock",
                "turnId": turn_id,
                "itemId": "message-1",
                "delta": content,
            },
        }
    )
    send(
        {
            "method": "item/completed",
            "params": {
                "threadId": "thread-mock",
                "turnId": turn_id,
                "item": {"id": "message-1", "type": "agentMessage", "text": content},
            },
        }
    )
    send(
        {
            "method": "turn/completed",
            "params": {
                "threadId": "thread-mock",
                "turn": {"id": turn_id, "items": [], "status": status},
            },
        }
    )


def report_requests(turn_id, *requests):
    """Each request to the model in a turn, with what the thread used so far."""
    total = {}
    for request in requests:
        total = {name: total.get(name, 0) + value for name, value in request.items()}
        usage = {"total": total, "last": request, "modelContextWindow": 258400}
        params = {"threadId": "thread-mock", "turnId": turn_id, "tokenUsage": usage}
        send({"method": "thread/tokenUsage/updated", "params": params})


def request_usage(input_tokens, cached, output, reasoning):
    return {
        "totalTokens": input_tokens + output,
        "inputTokens": input_tokens,
        "cachedInputTokens": cached,
        "cacheWriteInputTokens": 0,
        "outputTokens": output,
        "reasoningOutputTokens": reasoning,
    }


def report_token_usage(turn_id, instruction):
    """Like Codex 0.177: `total` adds up the whole thread, and `last` is the last request."""
    last = {
        "totalTokens": 15594,
        "inputTokens": 15588,
        "cachedInputTokens": 13734,
        "cacheWriteInputTokens": 0,
        "outputTokens": 6,
        "reasoningOutputTokens": 0,
    }
    usage = {
        "total": {**last, "totalTokens": 29336, "inputTokens": 29325, "outputTokens": 11},
        "last": last,
        "modelContextWindow": 258400,
    }
    if instruction.endswith("without a window"):
        usage["modelContextWindow"] = None
    elif instruction.endswith("without the last request"):
        del usage["last"]
    params = {"threadId": "thread-mock", "turnId": turn_id, "tokenUsage": usage}
    send({"method": "thread/tokenUsage/updated", "params": params})


approval_request_id = None
question_request_id = None
tool_approval_request_id = None
active_turn_id = None
tools = None
for raw_line in sys.stdin:
    message = json.loads(raw_line)
    method = message.get("method")
    request_id = message.get("id")
    params = message.get("params") or {}
    if method == "initialize":
        send({"id": request_id, "result": {"serverInfo": {"name": "mock", "version": "1"}}})
    elif method == "initialized":
        continue
    elif method == "thread/resume" and params["threadId"] == "thread-deleted":
        error = {"code": -32600, "message": "no rollout found for thread id thread-deleted"}
        send({"id": request_id, "error": error})
    elif method in {"thread/start", "thread/resume"}:
        tools = params.get("config")
        developer_instructions = params.get("developerInstructions")
        thread_id = params.get("threadId", "thread-mock")
        send({"id": request_id, "result": {"thread": {"id": thread_id}}})
    elif method == "config/read":
        if os.environ.get("MOCK_CODEX_CONFIG_FAILS"):
            send({"id": request_id, "error": {"code": -32603, "message": "Bad config.toml"}})
            continue
        own = os.environ.get("MOCK_CODEX_DEVELOPER_INSTRUCTIONS")
        config = {"model": None, "developer_instructions": own}
        send({"id": request_id, "result": {"config": config, "origins": {}}})
    elif method == "model/list":
        models = [
            {
                "model": "other",
                "displayName": "Other",
                "isDefault": False,
                "supportedReasoningEfforts": [],
                "defaultReasoningEffort": "low",
            },
            {
                "model": "recommended",
                "displayName": "Recommended",
                "isDefault": True,
                "supportedReasoningEfforts": [
                    {"reasoningEffort": "medium", "description": "Balanced"}
                ],
                "defaultReasoningEffort": "medium",
            },
        ]
        send({"id": request_id, "result": {"data": models}})
    elif method == "account/rateLimits/read":
        send(
            {
                "id": request_id,
                "result": {
                    "rateLimits": {
                        "limitId": "codex",
                        "primary": {
                            "usedPercent": 25,
                            "resetsAt": 4102444800,
                            "windowDurationMins": 300,
                        },
                        "secondary": {
                            "usedPercent": 100,
                            "resetsAt": 4103049600,
                            "windowDurationMins": 10080,
                        },
                    }
                },
            }
        )
    elif method == "turn/start":
        # A message with only images has no text.
        text = [item["text"] for item in params["input"] if item["type"] == "text"]
        instruction = text[0] if text else ""
        active_turn_id = "turn-mock"
        send({"id": request_id, "result": {"turn": {"id": active_turn_id}}})
        if instruction == "invalid json":
            print("not-json", flush=True)
            break
        if instruction == "request approval":
            approval_request_id = 900
            send(
                {
                    "id": approval_request_id,
                    "method": "item/commandExecution/requestApproval",
                    "params": {
                        "threadId": "thread-mock",
                        "turnId": active_turn_id,
                        "itemId": "command-1",
                        "startedAtMs": 1,
                        "command": "git status",
                    },
                }
            )
        elif instruction in ("ask a question", "ask a question without secrets"):
            question_request_id = 901
            options = [
                {"label": "develop", "description": "The default"},
                {"label": "main", "description": "Production"},
            ]
            send(
                {
                    "id": question_request_id,
                    "method": "item/tool/requestUserInput",
                    "params": {
                        "threadId": "thread-mock",
                        "turnId": active_turn_id,
                        "itemId": "question-1",
                        "isBlocking": False,
                        "autoResolutionMs": None,
                        "questions": [
                            {
                                "id": "base",
                                "header": "Base",
                                "question": "Which base?",
                                "isOther": True,
                                "isSecret": False,
                                "options": options,
                            },
                            {
                                "id": "token",
                                "header": "Token",
                                "question": "Which token?",
                                "isOther": False,
                                "isSecret": True,
                                "options": None,
                            },
                        ][: 1 if instruction.endswith("without secrets") else 2],
                    },
                }
            )
        elif instruction == "reconnect":
            send(
                {
                    "method": "error",
                    "params": {
                        "threadId": "thread-mock",
                        "turnId": active_turn_id,
                        "error": {"message": "Reconnecting 1/5"},
                        "willRetry": True,
                    },
                }
            )
            complete_turn(active_turn_id)
        elif instruction == "use tokens in two requests":
            # A turn from before the thread resumed is not this one.
            report_requests("turn-earlier", request_usage(900, 0, 90, 0))
            report_requests(
                active_turn_id, request_usage(1000, 800, 50, 10), request_usage(1200, 1100, 70, 0)
            )
            complete_turn(active_turn_id)
        elif instruction == "fail after using tokens":
            report_requests(active_turn_id, request_usage(500, 100, 20, 5))
            complete_turn(active_turn_id, status="failed")
        elif instruction.startswith("report token usage"):
            report_token_usage(active_turn_id, instruction)
            complete_turn(active_turn_id)
        # The paths of attached files may follow the instruction.
        elif instruction == "" or instruction.startswith("say the input"):
            complete_turn(active_turn_id, json.dumps(params["input"]))
        elif instruction == "say the model":
            complete_turn(active_turn_id, f"Model: {params['model']}")
        elif instruction == "say the preferences":
            complete_turn(active_turn_id, f"{params['effort']} {params['approvalsReviewer']}")
        elif instruction == "request tool approval":
            tool_approval_request_id = 902
            meta = {
                "codex_approval_kind": "mcp_tool_call",
                "tool_name": "capture",
                "tool_description": "Save a note.",
                "tool_params": {"title": "Decision"},
            }
            send(
                {
                    "id": tool_approval_request_id,
                    "method": "mcpServer/elicitation/request",
                    "params": {
                        "threadId": "thread-mock",
                        "turnId": active_turn_id,
                        "serverName": "brainbro",
                        "mode": "form",
                        "message": "Allow the brainbro MCP server to run tool capture?",
                        "requestedSchema": {"type": "object", "properties": {}},
                        "_meta": meta,
                    },
                }
            )
        elif instruction == "request another elicitation":
            send(
                {
                    "id": 903,
                    "method": "mcpServer/elicitation/request",
                    "params": {
                        "threadId": "thread-mock",
                        "serverName": "brainbro",
                        "mode": "form",
                        "message": "Pick a color",
                        "requestedSchema": {"type": "object", "properties": {}},
                    },
                }
            )
        elif instruction == "say the memory":
            memory_token = os.environ.get("AGENTANGO_BRAINBRO_TOKEN")
            reply = [tools, memory_token, developer_instructions]
            complete_turn(active_turn_id, json.dumps(reply))
        elif instruction == "say the tools":
            complete_turn(active_turn_id, json.dumps([tools, os.environ["AGENTANGO_MCP_TOKEN"]]))
        elif instruction == "wait for cancellation":
            continue
        elif instruction == "run a long command":
            item = {"id": "command-2", "type": "commandExecution", "command": "sleep 60"}
            send({"method": "item/started", "params": {"threadId": "thread-mock", "item": item}})
        elif instruction == "leave a command running":
            item = {"id": "command-1", "type": "commandExecution", "command": "npm run dev"}
            send({"method": "item/started", "params": {"threadId": "thread-mock", "item": item}})
            complete_turn(active_turn_id)
        elif instruction == "print a large file":
            complete_turn(active_turn_id, "x" * 200_000)
        elif instruction == "take a while":
            time.sleep(0.3)
            complete_turn(active_turn_id, "Finished the long turn")
        else:
            complete_turn(active_turn_id)
    elif request_id == approval_request_id:
        complete_turn(active_turn_id, f"Approval decision: {message['result']['decision']}")
    elif request_id == tool_approval_request_id:
        complete_turn(active_turn_id, f"Tool approval: {json.dumps(message['result'])}")
    elif request_id == 903:
        complete_turn(active_turn_id, f"Elicitation: {json.dumps(message)}")
    elif request_id == question_request_id:
        complete_turn(active_turn_id, f"Answers: {json.dumps(message['result']['answers'])}")
    elif method == "turn/interrupt":
        send({"id": request_id, "result": {}})
        send(
            {
                "method": "turn/completed",
                "params": {
                    "threadId": "thread-mock",
                    "turn": {"id": active_turn_id, "items": [], "status": "interrupted"},
                },
            }
        )
