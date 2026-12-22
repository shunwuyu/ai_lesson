# Evaluating and Improving Agentic Application

## 陌生单词

tactics 战术
disciplined 自律的
eval driven 评估驱动
despite 尽管
hold off  推迟
robust 健壮的
deterministic 确定的
barrier 障碍
expansive 广阔的 
precise 精确的
advantage  优势



Evaluating： 给智能体的表现“打分体检”
看它做的事对不对、稳不稳，先摸清它现在几斤几两，才知道该往哪儿改。

Improving 改得更好

Arize AI 是一家专做 AI/智能体「可观测性 + 评估 + 持续改进」的平台公司

But then to break through to a higher level of performance, to make something production ready, requires a disciplined, evals-driven method of development.

build evals and when to put them into place is a key skill 

## 为啥会推迟评估？
1. 从哪里开始
知道evals 很有价值， 
2. 怎么做， 如何做好
它们与人们习惯的确定性测试截然不同。
它们也从传统的机器学习世界中带来了很多包袱，这使得它们在开始时非常吓人。




完全同意。我认为，正如你所说，和一年前、甚至仅仅六个月前相比，智能体在完成这类软件闭环式自动改进上的效能差距非常明显。

每周都有新模型发布，而每次我们去试用，都会发现它们在这套流程上做得越来越好了。

所以，现在投身评测（evals）领域，是一个非常令人兴奋的时代。
没错，话虽如此，我仍然坚信：评测依然是人类需要掌握的一项重要能力，而不是交给智能体去……
去执行的技能。

因为评测这件事，本质上就是让优化标准与人类偏好保持对齐。

且通常，编码智能体根本不知道人偏好什么。
所以作为人的开发者（也就是你），相比智能体拥有上下文上的优势；
除非你找到办法把这份上下文交给智能体（我们现在就是通过帮助定义 / 塑造评测标准来做到这点），
否则不可能把人从闭环里拿掉。
这也就是为什么 “会做评测” 是人的能力，而不只是智能体的能力。

没错。我一直是这么说的：
“好” 的标准只存在于你自己脑子里；
除非你把它明确表达出来，
否则 Agent（智能体）永远不会知道到底什么才算 “好”。

所以，把 “好” 的定义尽量铺得全面、尽量写得细致、尽量定得精准，这恰恰就是人类价值在评测（evals）中发挥作用的地方。

知道如何构建和使用evals是AI工程的关键技能。