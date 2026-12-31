import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { createPortal } from 'react-dom'

globalThis.React = React
globalThis.ReactDOM = { createRoot, createPortal }
