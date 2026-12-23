#!/bin/sh

if [ -d "./dist" ]; then
  rm -rf ./dist
fi

mkdir ./dist

cp ./index.html ./dist/
cp ./InitialPosition.csv ./dist/
cp ./InitialPosition1811.csv ./dist/
cp ./kifu.js ./dist/
cp ./webkc.css ./dist/
cp ./webkc.js ./dist/
cp ./worker.js ./dist/
cp ./super_ultra_engine.js ./dist/
cp ./webkc_js_runtime.js ./dist/
cp ./runtime_loader.js ./dist/
cp ./LICENSE ./dist/

cp -r ./css ./dist/
cp -r ./lib ./dist/

if [ -d "./pkg" ]; then
  cp -r ./pkg ./dist/
fi
