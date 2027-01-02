// internal/context/skill.go
package context

import (
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

// Skill 定义了从 SKILL.md 中解析出的标准化技能结构
type Skill struct {
	Name        string
	Description string
	Body        string // Markdown 正文指令
}

// SkillLoader 负责从本地文件系统中加载并解析符合规范的技能模板
type SkillLoader struct {
	workDir string
}

func NewSkillLoader(workDir string) *SkillLoader {
	return &SkillLoader{workDir: workDir}
}

// LoadAll 扫描 .claw/skills 目录，解析所有 SKILL.md，并格式化为字符串准备注入 Context
func (s *SkillLoader) LoadAll() string {
	// 1. 构建技能目录路径
	skillBaseDir := filepath.Join(s.workDir, ".claw", "skills")

	// 如果目录不存在，说明当前工作区没有配置技能，静默返回
	if _, err := os.Stat(skillBaseDir); os.IsNotExist(err) {
		return ""
	}
	// 声明了一个字符串构建器，用于把扫描到的所有 SKILL.md 技能内容高效拼接成一段文本，
	// 之后再注入到 Context 中。
	var skillsBuilder strings.Builder
	skillsBuilder.WriteString("\n### 可用专业技能 (Agent Skills)\n")
	skillsBuilder.WriteString("以下是你拥有的标准化外挂技能，请在符合 description 描述的场景下严格遵循其正文指令：\n\n")

	// 遍历查找 SKILL.md
	// 递归遍历指定目录树
	// 对每个文件或子目录，它都会调用回调函数，传入该文件或子目录的路径
	err := filepath.WalkDir(skillBaseDir, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		// 仅处理名为 SKILL.md 的文件
		if !d.IsDir() && d.Name() == "SKILL.md" {
			// 同步阻塞调用
			content, err := os.ReadFile(path)
			if err == nil {
				// 解析技能内容
				skill := parseSkillMD(string(content))

				// 将解析后的技能按结构注入
				skillsBuilder.WriteString(fmt.Sprintf("#### 技能名称: %s\n", skill.Name))
				skillsBuilder.WriteString(fmt.Sprintf("**触发条件**: %s\n\n", skill.Description))
				skillsBuilder.WriteString("**执行指南**:\n")
				skillsBuilder.WriteString(skill.Body)
				skillsBuilder.WriteString("\n\n---\n")
			}
		}
		return nil
	})

	if err != nil || skillsBuilder.Len() < 100 {
		return ""
	}

	return skillsBuilder.String()
}

// parseSkillMD 极简解析带有 YAML Frontmatter 的 Markdown 内容
func parseSkillMD(content string) Skill {
	// 初始化技能结构体
	// 直接返回这个小结构体的值， 无需修改共享状态
	skill := Skill{
		Name:        "Unknown Skill",
		Description: "No description provided.",
		Body:        content, // 默认将全量内容作为 body
	}

	// 简单解析 YAML Frontmatter (以 --- 包裹)
	// 先判断文件开头是否为 YAML Frontmatter 的
	// `---` （兼容 LF 和 CRLF 两种换行），
	// 再把它按`---` 切成三段：前缀、元数据和正文。
	if strings.HasPrefix(content, "---\n") || strings.HasPrefix(content, "---\r\n") {
		parts := strings.SplitN(content, "---", 3)
		if len(parts) == 3 {
			// 0 为空
			//1 为 元数据区
			frontmatter := parts[1]
			// 2 为剩余部分
			skill.Body = strings.TrimSpace(parts[2])

			// 逐行提取 metadata
			lines := strings.Split(frontmatter, "\n")
			for _, line := range lines {
				line = strings.TrimSpace(line)
				if strings.HasPrefix(line, "name:") {
					skill.Name = strings.TrimSpace(strings.TrimPrefix(line, "name:"))
				} else if strings.HasPrefix(line, "description:") {
					skill.Description = strings.TrimSpace(strings.TrimPrefix(line, "description:"))
				}
			}
		}
	}

	return skill
}
