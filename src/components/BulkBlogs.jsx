import React, { useState, useEffect, useMemo } from 'react';
import { api } from '@/utils/Api';
import Papa from 'papaparse';
import { SITES, siteLabel } from '@/lib/sites';
const SERVICE_TAGS = [
  'Accounting', 'Content Writing', 'Design', 'Development', 'Digital Marketing',
  'Legal', 'Recruitment', 'Sales', 'Video Editing', 'Virtual Assistant', 'Others'
];

const PUBLISH_ENDPOINT = '/api/blogs';

const DEFAULT_STYLING = {
  fontSize: '18px',
  lineHeight: '1.7',
  letterSpacing: '-0.01em',
  fontFamily: "'Poppins', sans-serif",
};

// ---------- WordPress WXR parsing helpers ----------

// Read a namespaced child (e.g. "wp:post_type", "content:encoded") of an XML element.
const child = (el, tag) => {
  const found = el.getElementsByTagName(tag)[0];
  return found ? found.textContent : '';
};

// WordPress stores paragraphs as plain line breaks (wpautop). Convert them to <p> tags
// and strip Gutenberg block comments so the content renders correctly here.
const normalizeContent = (html) => {
  let out = (html || '').replace(/<!--\s*\/?wp:[\s\S]*?-->/g, '').trim();
  if (!out) return '';
  const hasBlockTags = /<(p|h[1-6]|ul|ol|table|blockquote|figure|div)[\s>]/i.test(out);
  if (!hasBlockTags) {
    out = out
      .split(/\n\s*\n/)
      .map((chunk) => chunk.trim())
      .filter(Boolean)
      .map((chunk) => `<p>${chunk.replace(/\n/g, '<br>')}</p>`)
      .join('');
  }
  return out;
};

const stripHtml = (html) => {
  const doc = new DOMParser().parseFromString(html || '', 'text/html');
  return (doc.body.textContent || '').replace(/\s+/g, ' ').trim();
};

const parseWordPressXml = (xmlText) => {
  const xml = new DOMParser().parseFromString(xmlText, 'application/xml');
  if (xml.getElementsByTagName('parsererror').length) {
    throw new Error('This file is not valid XML. Export it from WordPress via Tools → Export.');
  }

  const items = Array.from(xml.getElementsByTagName('item'));
  if (!items.length) throw new Error('No posts found in this file.');

  // Map attachment IDs → URLs so featured images (_thumbnail_id) can be resolved.
  const attachments = {};
  items.forEach((item) => {
    if (child(item, 'wp:post_type') === 'attachment') {
      attachments[child(item, 'wp:post_id')] = child(item, 'wp:attachment_url') || child(item, 'guid');
    }
  });

  return items
    .filter((item) => child(item, 'wp:post_type') === 'post')
    .map((item) => {
      const meta = {};
      Array.from(item.getElementsByTagName('wp:postmeta')).forEach((m) => {
        meta[child(m, 'wp:meta_key')] = child(m, 'wp:meta_value');
      });

      const categories = [];
      const wpTags = [];
      Array.from(item.getElementsByTagName('category')).forEach((c) => {
        const domain = c.getAttribute('domain');
        if (domain === 'category') categories.push(c.textContent.trim());
        else if (domain === 'post_tag') wpTags.push(c.textContent.trim());
      });

      const content = normalizeContent(child(item, 'content:encoded'));
      const excerpt = stripHtml(child(item, 'excerpt:encoded'));

      // Fall back to the first image in the post body if no featured image is set.
      let featuredImage = attachments[meta._thumbnail_id] || '';
      if (!featuredImage) {
        const firstImg = content.match(/<img[^>]+src=["']([^"']+)["']/i);
        if (firstImg) featuredImage = firstImg[1];
      }

      return {
        id: child(item, 'wp:post_id'),
        title: stripHtml(child(item, 'title')),
        slug: child(item, 'wp:post_name'),
        status: child(item, 'wp:status'),
        date: child(item, 'wp:post_date'),
        creator: child(item, 'dc:creator'),
        content,
        featuredImage,
        categories,
        wpTags,
        // Yoast SEO or Rank Math, whichever was used on the old site
        metaTitle: stripHtml(meta._yoast_wpseo_title || meta.rank_math_title || ''),
        metaDescription: stripHtml(
          meta._yoast_wpseo_metadesc || meta.rank_math_description || excerpt || ''
        ).slice(0, 300),
      };
    })
    .filter((p) => p.title && p.content);
};

// ---------- CSV / Excel helpers ----------

// Fields we can import, with the column names commonly produced by WordPress
// export plugins (WP All Export, WP Import Export, etc.). Matching ignores case,
// spaces, underscores and dashes.
const SHEET_FIELDS = [
  { key: 'title', label: 'Title', required: true, aliases: ['title', 'post title', 'post_title', 'name', 'blog title', 'heading'] },
  { key: 'content', label: 'Content', required: true, aliases: ['content', 'post content', 'post_content', 'body', 'description', 'html', 'blog content'] },
  { key: 'featuredImage', label: 'Featured image URL', aliases: ['featured image', 'featured_image', 'image url', 'image', 'image featured', 'thumbnail', 'featured image url', 'cover image', 'images', 'attachment url'] },
  { key: 'slug', label: 'Slug', aliases: ['slug', 'post name', 'post_name', 'permalink', 'url'] },
  { key: 'date', label: 'Date', aliases: ['date', 'post date', 'post_date', 'published', 'publish date', 'created at', 'created'] },
  { key: 'status', label: 'Status', aliases: ['status', 'post status', 'post_status'] },
  { key: 'categories', label: 'Categories', aliases: ['categories', 'category', 'post category'] },
  { key: 'creator', label: 'Author', aliases: ['author', 'author name', 'author username', 'post author', 'creator', 'author display name'] },
  { key: 'metaTitle', label: 'SEO title', aliases: ['meta title', 'seo title', 'yoast title', '_yoast_wpseo_title', 'rank math title', 'rank_math_title'] },
  { key: 'metaDescription', label: 'SEO description', aliases: ['meta description', 'seo description', 'yoast meta description', '_yoast_wpseo_metadesc', 'rank_math_description', 'excerpt', 'post excerpt', 'post_excerpt'] },
];

const normalizeHeader = (h) => String(h || '').toLowerCase().replace(/[\s_\-]+/g, '');

const autoDetectMapping = (headers) => {
  const mapping = {};
  const used = new Set();
  SHEET_FIELDS.forEach((field) => {
    const wanted = field.aliases.map(normalizeHeader);
    const match = headers.find((h) => !used.has(h) && wanted.includes(normalizeHeader(h)));
    if (match) {
      mapping[field.key] = match;
      used.add(match);
    } else {
      mapping[field.key] = '';
    }
  });
  return mapping;
};

const readSheetRows = async (file) => {
  const name = file.name.toLowerCase();
  if (name.endsWith('.csv')) {
    const text = await file.text();
    const parsed = Papa.parse(text, { header: true, skipEmptyLines: 'greedy' });
    return { headers: parsed.meta.fields || [], rows: parsed.data };
  }
  // .xlsx / .xls — loaded only when needed so the main bundle stays small
  const XLSX = await import('xlsx');
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(ws, { defval: '', raw: false, dateNF: 'yyyy-mm-dd hh:mm:ss' });
  const headers = (XLSX.utils.sheet_to_json(ws, { header: 1 })[0] || []).map(String);
  return { headers, rows };
};

const splitList = (value) =>
  String(value || '')
    .split(/\s*[|;,>]\s*/)
    .map((s) => s.trim())
    .filter(Boolean);

const rowsToPosts = (rows, mapping) =>
  rows
    .map((row, i) => {
      const get = (key) => (mapping[key] ? String(row[mapping[key]] ?? '').trim() : '');
      const content = normalizeContent(get('content'));
      let featuredImage = splitList(get('featuredImage')).find((u) => /^https?:\/\//i.test(u)) || '';
      if (!featuredImage) {
        const firstImg = content.match(/<img[^>]+src=["']([^"']+)["']/i);
        if (firstImg) featuredImage = firstImg[1];
      }
      // If the slug column holds a full URL, keep only the last path segment.
      const slug = get('slug').replace(/\/+$/, '').split('/').pop();
      const rawStatus = get('status').toLowerCase();
      return {
        id: `row-${i}`,
        title: stripHtml(get('title')),
        slug,
        status: !rawStatus || rawStatus === 'published' ? 'publish' : rawStatus,
        date: get('date'),
        creator: get('creator'),
        content,
        featuredImage,
        categories: splitList(get('categories')),
        wpTags: [],
        metaTitle: stripHtml(get('metaTitle')),
        metaDescription: stripHtml(get('metaDescription')).slice(0, 300),
      };
    })
    .filter((p) => p.title && p.content);

// Imported HTML (WordPress/CSV) has newlines and indentation between tags.
// Blogs are rendered inside `.ql-editor`, which uses `white-space: pre-wrap`,
// so that whitespace shows up as blank gaps between list items and blocks.
// The Quill editor never produces it, so strip whitespace around block-level
// tags to match what a normal publish (or a re-save in Manage Blogs) sends.
const BLOCK_TAGS = 'p|ul|ol|li|h[1-6]|blockquote|table|thead|tbody|tfoot|tr|td|th|div|figure|figcaption|hr|br|section|article';
const BLOCK_TAG_WS = new RegExp(`\\s*(<\\/?(?:${BLOCK_TAGS})\\b[^>]*>)\\s*`, 'gi');
// Any newline left after that sits inside a paragraph and is an intended line
// break (WordPress turns these into <br>), so keep it as a real <br>.
const cleanHtml = (html) =>
  String(html || '')
    .replace(/\r\n?/g, '\n')
    .replace(BLOCK_TAG_WS, '$1')
    .trim()
    .replace(/[ \t]*\n[ \t]*/g, '<br>');

const toIsoDate = (value) => {
  if (!value) return undefined;
  const d = new Date(String(value).replace(' ', 'T'));
  return isNaN(d.getTime()) ? undefined : d.toISOString();
};

// ---------- Component ----------

const BulkBlogs = ({ onClose }) => {
  const [fileName, setFileName] = useState('');
  const [xmlPosts, setXmlPosts] = useState([]);
  // CSV / Excel state
  const [sheetHeaders, setSheetHeaders] = useState([]);
  const [sheetRows, setSheetRows] = useState([]);
  const [mapping, setMapping] = useState({});
  const isSheet = sheetHeaders.length > 0;
  const [selectedIds, setSelectedIds] = useState([]);
  const [includeDrafts, setIncludeDrafts] = useState(false);
  const [parseError, setParseError] = useState('');

  const [selectedSites, setSelectedSites] = useState([]);
  const [selectedTags, setSelectedTags] = useState([]);

  const [authorsList, setAuthorsList] = useState([]);
  const [authorChoice, setAuthorChoice] = useState('');

  const [isPublishing, setIsPublishing] = useState(false);
  const [results, setResults] = useState({}); // id -> { ok, message }

  useEffect(() => {
    api
      .get(`/api/authors`)
      .then((res) => {
        setAuthorsList(res.data || []);
        if (res.data?.length) setAuthorChoice(res.data[0].name);
      })
      .catch((err) => console.error('Failed to fetch authors', err));
  }, []);

  const posts = useMemo(
    () => (isSheet ? rowsToPosts(sheetRows, mapping) : xmlPosts),
    [isSheet, sheetRows, mapping, xmlPosts]
  );

  // When the column mapping changes, reselect all published posts.
  useEffect(() => {
    if (isSheet) setSelectedIds(posts.filter((p) => p.status === 'publish').map((p) => p.id));
  }, [isSheet, posts]);

  const missingRequired = isSheet
    ? SHEET_FIELDS.filter((f) => f.required && !mapping[f.key]).map((f) => f.label)
    : [];

  const visiblePosts = useMemo(
    () => posts.filter((p) => includeDrafts || p.status === 'publish'),
    [posts, includeDrafts]
  );

  const toggle = (setList, item) =>
    setList((prev) => (prev.includes(item) ? prev.filter((i) => i !== item) : [...prev, item]));

  const handleFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setParseError('');
    setResults({});
    setFileName(file.name);
    setXmlPosts([]);
    setSheetHeaders([]);
    setSheetRows([]);
    setMapping({});
    setSelectedIds([]);
    e.target.value = ''; // allow re-selecting the same file

    try {
      const name = file.name.toLowerCase();
      if (name.endsWith('.xml')) {
        const parsed = parseWordPressXml(await file.text());
        setXmlPosts(parsed);
        setSelectedIds(parsed.filter((p) => p.status === 'publish').map((p) => p.id));
      } else if (/\.(csv|xlsx|xls)$/.test(name)) {
        const { headers, rows } = await readSheetRows(file);
        if (!headers.length || !rows.length) throw new Error('The file has no rows. The first row must contain column names.');
        setSheetHeaders(headers);
        setSheetRows(rows);
        setMapping(autoDetectMapping(headers));
      } else {
        throw new Error('Unsupported file. Upload a WordPress .xml export, a .csv, or an Excel (.xlsx) file.');
      }
    } catch (err) {
      setParseError(err.message);
    }
  };

  const toggleAll = () => {
    const ids = visiblePosts.map((p) => p.id);
    const allSelected = ids.every((id) => selectedIds.includes(id));
    setSelectedIds(allSelected ? selectedIds.filter((id) => !ids.includes(id)) : [...new Set([...selectedIds, ...ids])]);
  };

  const resolveAuthor = (post) => {
    if (authorChoice === '__wp__') {
      return { name: post.creator || 'Admin', image: '', link: '', description: '' };
    }
    const a = authorsList.find((x) => x.name === authorChoice);
    return {
      name: a?.name || authorChoice || 'Admin',
      image: a?.image || '',
      link: a?.link || '',
      description: a?.description || '',
    };
  };

  const toPublish = visiblePosts.filter((p) => selectedIds.includes(p.id));

  const handlePublishAll = async () => {
    if (!toPublish.length) return alert('Select at least one post.');
    if (!selectedSites.length) return alert('Select at least one website to publish to.');
    if (!authorChoice) return alert('Select an author.');
    if (!window.confirm(`Publish ${toPublish.length} post(s) to ${selectedSites.map(siteLabel).join(', ')}?`)) return;

    setIsPublishing(true);
    setResults({});

    // Sequential so the API isn't flooded and each result is reported clearly.
    for (const post of toPublish) {
      // The single-post editor requires a cover image; the API expects one too.
      if (!post.featuredImage) {
        setResults((r) => ({ ...r, [post.id]: { ok: false, message: 'Skipped: no featured image found for this post' } }));
        continue;
      }

      const payload = {
        title: post.title.trim(),
        content: cleanHtml(post.content),
        featuredImage: post.featuredImage,
        faqs: [],
        targetWebsites: selectedSites,
        tags: selectedTags,
        categories: post.categories,
        styling: DEFAULT_STYLING,
        author: resolveAuthor(post),
        metaTitle: post.metaTitle || post.title,
        metaDescription: post.metaDescription || '',
      };
      // Only send optional fields when they hold a real value. A blank slug ("")
      // stops the API from generating one from the title and collides on the
      // unique slug index, which the server reports as a 500.
      const slug = (post.slug || '').trim();
      if (slug) payload.slug = slug;
      const createdAt = toIsoDate(post.date);
      if (createdAt) payload.createdAt = createdAt;

      try {
        await api.post(`${PUBLISH_ENDPOINT}`, payload);
        setResults((r) => ({ ...r, [post.id]: { ok: true, message: 'Published' } }));
      } catch (err) {
        // No response at all = blocked by CORS, server down, or connection dropped.
        const status = err.response?.status;
        const detail = err.response?.data?.error || err.response?.data?.message || err.message;
        const message = err.response
          ? status === 500
            ? `500: ${detail} (often a post with this slug already exists, so check the server log)`
            : `${status}: ${detail}`
          : `Network error: no response from ${api.defaults.baseURL} (blocked by CORS from ${window.location.origin}, or server unreachable)`;
        console.error('Bulk publish failed for', post.title, err);
        setResults((r) => ({ ...r, [post.id]: { ok: false, message } }));
      }
    }

    setIsPublishing(false);
  };

  const doneCount = Object.values(results).filter((r) => r.ok).length;
  const failCount = Object.values(results).filter((r) => !r.ok).length;

  return (
    <div className="bg-white rounded-[2rem] border border-slate-200 flex flex-col max-h-[90vh] overflow-hidden">
      {/* Header */}
      <div className="flex items-start justify-between px-8 pt-8 pb-4 border-b border-slate-100">
        <div>
          <h3 className="text-2xl font-black uppercase tracking-tight text-slate-900">Bulk Import from WordPress</h3>
          <p className="text-sm text-slate-500 mt-1">
            Upload a WordPress export (<b>Tools → Export → Posts</b>, .xml) or a <b>.csv / .xlsx</b> with one post per row.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={isPublishing}
          className="text-slate-400 hover:text-slate-900 text-2xl leading-none px-2 disabled:opacity-40"
          aria-label="Close"
        >
          ×
        </button>
      </div>

      <div className="overflow-y-auto px-8 py-6 space-y-6">
        {/* File input */}
        <label className="block border-2 border-dashed border-slate-200 rounded-2xl p-6 text-center cursor-pointer hover:border-[#1A4484] transition-colors">
          <input
            type="file"
            accept=".xml,.csv,.xlsx,.xls,text/xml,application/xml,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
            onChange={handleFile}
            className="hidden"
            disabled={isPublishing}
          />
          <span className="text-sm font-bold text-slate-700">
            {fileName ? `📄 ${fileName}` : 'Click to choose a file (.xml, .csv or .xlsx)'}
          </span>
          {fileName && (
            <span className="block text-xs text-slate-500 mt-1">
              {isSheet ? `${sheetRows.length} rows · ` : ''}{posts.length} posts ready
            </span>
          )}
        </label>
        {parseError && <p className="text-sm text-red-600 font-semibold">{parseError}</p>}

        {/* Column mapping for CSV / Excel */}
        {isSheet && (
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-5">
            <p className="text-xs font-black uppercase tracking-widest text-slate-500 mb-1">Match your columns</p>
            <p className="text-xs text-slate-500 mb-4">Columns were detected automatically. Change any that are wrong.</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {SHEET_FIELDS.map((field) => (
                <label key={field.key} className="flex flex-col gap-1">
                  <span className="text-[11px] font-bold text-slate-600">
                    {field.label}{field.required && <span className="text-red-500"> *</span>}
                  </span>
                  <select
                    value={mapping[field.key] || ''}
                    onChange={(e) => setMapping((m) => ({ ...m, [field.key]: e.target.value }))}
                    disabled={isPublishing}
                    className={`border rounded-lg px-3 py-2 text-xs font-semibold bg-white focus:outline-none focus:border-[#1A4484] ${
                      field.required && !mapping[field.key] ? 'border-red-300' : 'border-slate-200'
                    }`}
                  >
                    <option value="">— Not in file —</option>
                    {sheetHeaders.map((h) => (
                      <option key={h} value={h}>{h}</option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            {missingRequired.length > 0 && (
              <p className="text-xs text-red-600 font-semibold mt-3">
                Choose the column for: {missingRequired.join(', ')}
              </p>
            )}
          </div>
        )}

        {posts.length > 0 && (
          <>
            {/* Target websites */}
            <div>
              <p className="text-xs font-black uppercase tracking-widest text-slate-500 mb-2">Publish to *</p>
              <div className="flex flex-wrap gap-2">
                {SITES.map(({ key: site, label }) => (
                  <button
                    key={site}
                    type="button"
                    onClick={() => toggle(setSelectedSites, site)}
                    className={`px-4 py-2 rounded-full text-xs font-bold border transition-colors ${
                      selectedSites.includes(site)
                        ? 'bg-[#1A4484] text-white border-[#1A4484]'
                        : 'bg-white text-slate-600 border-slate-200 hover:border-[#1A4484]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Tags */}
            <div>
              <p className="text-xs font-black uppercase tracking-widest text-slate-500 mb-2">Service tags (applied to all)</p>
              <div className="flex flex-wrap gap-2">
                {SERVICE_TAGS.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggle(setSelectedTags, tag)}
                    className={`px-3 py-1.5 rounded-full text-[11px] font-bold border transition-colors ${
                      selectedTags.includes(tag)
                        ? 'bg-black text-[#FFED00] border-black'
                        : 'bg-white text-slate-500 border-slate-200 hover:border-slate-400'
                    }`}
                  >
                    {tag}
                  </button>
                ))}
              </div>
            </div>

            {/* Author */}
            <div>
              <p className="text-xs font-black uppercase tracking-widest text-slate-500 mb-2">Author *</p>
              <select
                value={authorChoice}
                onChange={(e) => setAuthorChoice(e.target.value)}
                className="w-full border border-slate-200 rounded-xl px-4 py-2.5 text-sm font-semibold focus:outline-none focus:border-[#1A4484]"
              >
                <option value="" disabled>Select an author</option>
                {authorsList.map((a) => (
                  <option key={a.name} value={a.name}>{a.name}</option>
                ))}
                <option value="__wp__">Keep original WordPress author</option>
              </select>
            </div>

            {/* Post list */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <p className="text-xs font-black uppercase tracking-widest text-slate-500">
                  Posts ({toPublish.length} of {visiblePosts.length} selected)
                </p>
                <div className="flex items-center gap-4">
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                    <input type="checkbox" checked={includeDrafts} onChange={(e) => setIncludeDrafts(e.target.checked)} />
                    Show drafts
                  </label>
                  <button type="button" onClick={toggleAll} className="text-xs font-bold text-[#1A4484] hover:underline">
                    Select / deselect all
                  </button>
                </div>
              </div>

              <ul className="border border-slate-200 rounded-2xl divide-y divide-slate-100 max-h-72 overflow-y-auto">
                {visiblePosts.map((p) => {
                  const res = results[p.id];
                  return (
                    <li key={p.id} className="flex items-center gap-3 px-4 py-3">
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(p.id)}
                        onChange={() => toggle(setSelectedIds, p.id)}
                        disabled={isPublishing}
                      />
                      {p.featuredImage ? (
                        <img src={p.featuredImage} alt="" className="w-12 h-12 object-cover rounded-lg bg-slate-100 shrink-0" />
                      ) : (
                        <div className="w-12 h-12 rounded-lg bg-slate-100 shrink-0 flex items-center justify-center text-[9px] text-slate-400 font-bold">NO IMG</div>
                      )}
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-bold text-slate-800 truncate">{p.title}</p>
                        <p className="text-[11px] text-slate-400 truncate">
                          {p.date?.slice(0, 10)} · {p.status}
                          {p.categories.length > 0 && ` · ${p.categories.join(', ')}`}
                        </p>
                      </div>
                      {res && (
                        <span
                          title={res.message}
                          className={`text-[11px] font-bold shrink-0 max-w-[140px] truncate ${res.ok ? 'text-green-600' : 'text-red-600'}`}
                        >
                          {res.ok ? '✓ Published' : `✕ ${res.message}`}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          </>
        )}
      </div>

      {/* Footer */}
      {posts.length > 0 && (
        <div className="px-8 py-5 border-t border-slate-100 flex items-center justify-between gap-4">
          <p className="text-xs text-slate-500 font-semibold">
            {isPublishing
              ? `Publishing… ${doneCount + failCount} / ${toPublish.length}`
              : doneCount + failCount > 0
                ? `Done: ${doneCount} published, ${failCount} failed`
                : ''}
          </p>
          <button
            type="button"
            onClick={handlePublishAll}
            disabled={isPublishing || !toPublish.length}
            className="bg-[#1A4484] hover:bg-slate-900 text-white rounded-full text-xs font-black uppercase tracking-widest px-8 py-3 disabled:opacity-50 transition-colors"
          >
            {isPublishing ? 'Publishing…' : `Publish ${toPublish.length} Post${toPublish.length === 1 ? '' : 's'}`}
          </button>
        </div>
      )}
    </div>
  );
};

export default BulkBlogs;
