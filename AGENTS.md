# AGENTS.md

项目指引见 [CLAUDE.md](CLAUDE.md)。

隔离工作树内用显式工作目录和字面路径运行命令。只读检查其他分支可用 `git show <branch>:<path>`。本机环境事实（MySQL 实例、控制台编码等）见仓库根 `CLAUDE.local.md`（已 gitignore，仅存在于主检出目录；工作树需自行复制或导入），不要提交或写入入库文件。
