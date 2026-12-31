import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { compileIntent, compileComposition } from '../../packages/intent/src/index';
import { encodeContextToken } from '../../packages/clipboard/src/clipboard';
import { VectorDiagram } from '../../packages/components/src/VectorDiagram';

export { React, renderToStaticMarkup, compileIntent, compileComposition, encodeContextToken, VectorDiagram };
