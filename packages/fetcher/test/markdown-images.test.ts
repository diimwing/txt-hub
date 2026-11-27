import { describe, expect, it } from 'vitest';
import { filterImages } from '../src/images.ts';
import { htmlToMarkdown, TRUNCATED_NOTE } from '../src/markdown.ts';

const base = 'https://example.com/news/1';

describe('htmlToMarkdown', () => {
  it('keeps only paragraphs, ## headings, lists, bold, links and line breaks', () => {
    const md = htmlToMarkdown(
      `<h3>Title</h3><p>a<br>b <em>c</em> <u>d</u> <span style="color:red">e</span></p>
       <ul><li>one</li><li><strong>two</strong></li></ul>
       <p><a href="/x">link</a> <a href="javascript:alert(1)">bad</a> <img src="/i.png"></p>
       <script>alert(1)</script>`,
      { baseUrl: base },
    );
    expect(md).toBe('## Title\n\na\nb c d e\n\n-   one\n-   **two**\n\n[link](https://example.com/x) bad');
  });

  it('turns <br><br> into a paragraph break and a single <br> into a line break', () => {
    const md = htmlToMarkdown(
      `<p>intro<br><br><strong>■会場</strong><br>[福岡] A<br>[東京] B<br><br><br>※note <br> end<br></p><h2>T<br>2</h2>`,
      { baseUrl: base },
    );
    expect(md).toBe('intro\n\n**■会場**\n[福岡] A\n[東京] B\n\n※note\nend\n\n## T 2');
  });

  it('truncates long bodies with a note', () => {
    const md = htmlToMarkdown(`<p>${'あ'.repeat(500)}</p>`, { baseUrl: base, maxChars: 100 });
    expect(md.length).toBeLessThanOrEqual(100);
    expect(md.endsWith(TRUNCATED_NOTE)).toBe(true);
  });
});

describe('filterImages', () => {
  it('applies SPEC 5.9 rules', () => {
    const out = filterImages([
      { url: 'http://insecure.example/a.jpg', kind: 'photo' },
      { url: 'https://cdn.example/logo/site.png', kind: 'photo' },
      { url: 'https://cdn.example/tiny.png', kind: 'photo', width: 50, height: 400 },
      { url: 'https://cdn.example/1.jpg', kind: 'photo' },
      { url: 'https://cdn.example/1.jpg', kind: 'photo' },
      { url: 'https://cdn.example/2.jpg', kind: 'photo' },
      { url: 'https://cdn.example/3.jpg', kind: 'photo' },
      { url: 'https://cdn.example/4.jpg', kind: 'photo' },
      { url: 'https://cdn.example/5.jpg', kind: 'photo' },
    ]);
    expect(out.map((i) => i.url)).toEqual([
      'https://cdn.example/1.jpg',
      'https://cdn.example/2.jpg',
      'https://cdn.example/3.jpg',
      'https://cdn.example/4.jpg',
    ]);
  });
});
