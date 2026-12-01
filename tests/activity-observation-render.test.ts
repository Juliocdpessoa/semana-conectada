import {test,expect} from 'bun:test';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {ActivityObservationCell} from '../src/components/activity-observation-cell';
test('empty observations render a dash, not an empty action',()=>{
 for(const value of [null,undefined,'','  \n ']){
  const html=renderToStaticMarkup(createElement(ActivityObservationCell,{value}));
  expect(html).toContain('—');expect(html).not.toContain('<button');
 }
});
test('large multiline text and markup stay escaped in the clamped read-only preview',()=>{
 const value='<script>alert(1)</script>\n'+ 'A'.repeat(10000)+'\núltima linha';
 const html=renderToStaticMarkup(createElement(ActivityObservationCell,{value}));
 expect(html).toContain('line-clamp-2');expect(html).toContain('max-h-10');
 expect(html).toContain('&lt;script&gt;');expect(html).not.toContain('<script>');
 expect(html).toContain('última linha');expect(html).toContain('Ler observações completas');
});
