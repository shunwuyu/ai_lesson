async function runAgent(userInput, toolImpls, toolSchemas, maxSteps = 8) {
  const messages = [
    { role:'system', content:'你是助手，必要时使用工具。' },
    { role:'user', content:userInput },
  ];
  for (let step = 0; step < maxSteps; step++) {
    const reply = await callModel(messages, toolSchemas); // 带工具 schema 问模型
    messages.push(reply);                                 // assistant(含 tool_calls)
    if (!reply.tool_calls?.length) return reply.content;  // 无工具调用 = 最终答案
    for (const call of reply.tool_calls) {
      let result;
      try {                                              // 模型点菜，代码下厨
        result = await toolImpls[call.function.name](JSON.parse(call.function.arguments));
      } catch (e) { result = `Error: ${e.message}`; }     // 错误也作为 Observation 回传
      messages.push({ role:'tool', tool_call_id:call.id, content:JSON.stringify(result) });
    }
  }
  return 'Stopped: reached max steps.';                  // 兜底，不能返回空
}