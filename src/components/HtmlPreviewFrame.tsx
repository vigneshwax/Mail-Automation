import { sanitizeEmailHtml } from '../../shared/templateEngine.ts';

interface HtmlPreviewFrameProps {
  html: string;
  mode?: 'desktop' | 'mobile';
  title?: string;
  className?: string;
  iframeClassName?: string;
}

export function HtmlPreviewFrame({
  html,
  mode = 'desktop',
  title = 'HTML Email Preview',
  className = '',
  iframeClassName = 'min-h-[420px] h-full',
}: HtmlPreviewFrameProps) {
  const safeHtml = sanitizeEmailHtml(html);

  return (
    <div className={`w-full flex justify-center bg-slate-100 rounded-lg p-3 overflow-auto ${className}`}>
      <div
        className={`bg-white border border-slate-200 rounded-md overflow-hidden flex flex-col min-h-full transition-[max-width] duration-200 ${
          mode === 'mobile' ? 'w-full max-w-[390px]' : 'w-full max-w-full'
        }`}
      >
        <iframe
          title={title}
          sandbox=""
          srcDoc={safeHtml}
          className={`w-full flex-1 border-0 bg-white block ${iframeClassName}`}
        />
      </div>
    </div>
  );
}
