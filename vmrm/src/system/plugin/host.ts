import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import * as ReactDOM from "react-dom";

(globalThis as unknown as { __VMRM__: unknown }).__VMRM__ = { React, jsxRuntime, ReactDOM };
