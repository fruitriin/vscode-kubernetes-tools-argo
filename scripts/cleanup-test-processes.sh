#!/bin/bash

# Cleanup processes that may conflict with VS Code Extension Tests

echo "Checking for conflicting processes..."

# Check for npm run watch processes (parent npm process)
NPM_WATCH_PIDS=$(pgrep -f "npm.*watch" 2>/dev/null)
if [ -n "$NPM_WATCH_PIDS" ]; then
    echo "Found npm watch process(es): $NPM_WATCH_PIDS"
    echo "Killing npm watch processes and their children..."
    # Kill the npm process tree
    for pid in $NPM_WATCH_PIDS; do
        # Kill child processes first
        pkill -P $pid 2>/dev/null
        # Then kill the parent npm process
        kill $pid 2>/dev/null
    done
    sleep 1
else
    echo "No npm watch processes found"
fi

# Check for webpack watch processes (in case they're orphaned)
WEBPACK_PIDS=$(pgrep -f "webpack.*--watch" 2>/dev/null)
if [ -n "$WEBPACK_PIDS" ]; then
    echo "Found webpack watch process(es): $WEBPACK_PIDS"
    echo "Killing webpack watch processes..."
    pkill -f "webpack.*--watch"
    sleep 1
else
    echo "No webpack watch processes found"
fi

# Check for VS Code Extension Development Host processes
VSCODE_DEV_PIDS=$(pgrep -f "Visual Studio Code.*Extension Development Host" 2>/dev/null)
if [ -n "$VSCODE_DEV_PIDS" ]; then
    echo "Found VS Code Extension Development Host process(es): $VSCODE_DEV_PIDS"
    echo "Killing Extension Development Host processes..."
    pkill -f "Visual Studio Code.*Extension Development Host"
    sleep 1
else
    echo "No Extension Development Host processes found"
fi

# Check for Electron Extension Host processes
ELECTRON_PIDS=$(pgrep -f ".vscode-test.*Electron" 2>/dev/null)
if [ -n "$ELECTRON_PIDS" ]; then
    echo "Found Electron Extension Host process(es): $ELECTRON_PIDS"
    echo "Killing Electron Extension Host processes..."
    pkill -f ".vscode-test.*Electron"
    sleep 1
else
    echo "No Electron Extension Host processes found"
fi

# Check for Node.js Extension Test Runner processes
NODE_TEST_PIDS=$(pgrep -f "node.*runTest.js" 2>/dev/null)
if [ -n "$NODE_TEST_PIDS" ]; then
    echo "Found Node.js test runner process(es): $NODE_TEST_PIDS"
    echo "Killing Node.js test runner processes..."
    pkill -f "node.*runTest.js"
    sleep 1
else
    echo "No Node.js test runner processes found"
fi

echo "Cleanup complete!"
