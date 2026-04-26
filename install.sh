#!/bin/bash
# PDDL-LLM Planner Extension 安装脚本

set -e

EXTENSION_NAME="pddl-planner"
SOURCE_DIR="$(dirname "$0")/extension"

# 检测安装模式
INSTALL_MODE="${1:-global}"

if [ "$INSTALL_MODE" = "local" ]; then
    TARGET_DIR=".pi/extensions/$EXTENSION_NAME"
    echo "Installing to project-local directory: $TARGET_DIR"
else
    TARGET_DIR="$HOME/.pi/agent/extensions/$EXTENSION_NAME"
    echo "Installing to global directory: $TARGET_DIR"
fi

# 创建目标目录
mkdir -p "$TARGET_DIR"

# 复制扩展文件
cp -r "$SOURCE_DIR"/* "$TARGET_DIR/"

# 验证安装
if [ -f "$TARGET_DIR/index.ts" ]; then
    echo "✅ Extension installed successfully!"
    echo ""
    echo "Files installed:"
    ls -la "$TARGET_DIR"
    echo ""
    echo "To use the extension:"
    echo "  1. Restart Pi or run /reload"
    echo "  2. The 'pddl_planner' tool will be available"
    echo "  3. Use commands: /pddl-status, /pddl-assess <task>"
else
    echo "❌ Installation failed!"
    exit 1
fi