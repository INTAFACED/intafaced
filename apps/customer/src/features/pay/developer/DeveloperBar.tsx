import { useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, Building2, ChevronsUpDown, CircleHelp, Menu, Search } from 'lucide-react';
import {
  BrandBar,
  Button,
  ButtonLink,
  Field,
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from '@intafaced/ui/lit';
import { useSearchBox } from '../../../shared/search-entry';
import { developerCopy } from './copy';
import './bar.css';

const SUPPORT_HREF = '/support';

function AccountSwitcher() {
  const { t } = developerCopy.useCopy();
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className="pfo-business" aria-label={t('switchAccount')}>
        <span className="pfo-business-tile" aria-hidden="true">
          <Building2 size={16} />
        </span>
        <span className="pfo-business-text">
          <span className="pfo-business-name">{t('yourBusiness')}</span>
        </span>
        <ChevronsUpDown size={14} aria-hidden="true" className="pfo-business-chevron" />
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" size="wide" positionMethod="fixed">
        <PopoverTitle>{t('yourAccounts')}</PopoverTitle>
        <p className="lt-description">{t('chooseWhere')}</p>
        <div className="pfo-accounts">
          <a href="/home" onClick={() => setOpen(false)}>
            {t('personalAccount')}
            <span>{t('personalHome')}</span>
          </a>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function PhoneMenu() {
  const { t } = developerCopy.useCopy();
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen} modal>
      <PopoverTrigger className="pfo-menu-button" aria-label={t('openMenu')}>
        <Menu size={20} aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" size="wide" positionMethod="fixed" className="pfo-drawer">
        <PopoverTitle>{t('yourBusiness')}</PopoverTitle>
        <p className="lt-sr">{t('businessNavigation')}</p>
        <PopoverClose render={<Button tone="quiet" size="sm" />}>{t('closeMenu')}</PopoverClose>
        <a href="/home" className="pfo-drawer-back">
          <ArrowLeft size={14} aria-hidden="true" />
          {t('backToPersonal')}
        </a>
        <a href={SUPPORT_HREF} className="pfo-drawer-link">
          <CircleHelp size={14} aria-hidden="true" />
          {t('helpSupport')}
        </a>
      </PopoverContent>
    </Popover>
  );
}

function PageSearch() {
  const { t } = developerCopy.useCopy();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const returnTo = useRef<HTMLElement | null>(null);
  const field = useRef<HTMLInputElement>(null);
  useSearchBox({
    shown: open,
    open: (startText) => {
      if (!open) returnTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (startText !== undefined) setQuery(startText);
      setOpen(true);
    },
    close: () => change(false),
  });
  function change(next: boolean) {
    setOpen(next);
    if (!next) {
      setQuery('');
      const back = returnTo.current;
      returnTo.current = null;
      if (back) requestAnimationFrame(() => back.focus());
    }
  }
  return (
    <Popover open={open} onOpenChange={change}>
      <PopoverTrigger
        className="pfo-search-button"
        aria-label={t('searchLabel')}
        title={t('searchHint')}
        onClick={(event) => {
          returnTo.current = event.currentTarget;
        }}
      >
        <Search size={16} aria-hidden="true" />
        <span>{t('searchPages')}</span>
        <kbd aria-hidden="true">⌘K</kbd>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="end" size="wide" positionMethod="fixed" className="pfo-searchbox" initialFocus={field}>
        <PopoverTitle className="lt-sr">{t('searchLabel')}</PopoverTitle>
        <p className="lt-sr">{t('searchHint')}</p>
        <form role="search" onSubmit={(event) => event.preventDefault()}>
          <Field
            ref={field}
            type="search"
            label={t('searchLabel')}
            placeholder={t('searchPlaceholder')}
            value={query}
            maxLength={200}
            onChange={(e) => setQuery(e.target.value)}
          />
        </form>
        <p className="pfo-results-empty">{t('searchNothing')}</p>
      </PopoverContent>
    </Popover>
  );
}

export function DeveloperBar({ account }: { account: ReactNode }) {
  const { t } = developerCopy.useCopy();
  return (
    <header className="pfo-top" data-obscures="top">
      <div className="pfo-phone">
        <PhoneMenu />
      </div>
      <a className="pfo-brand" href="/home" aria-label={t('goToHome')}>
        <BrandBar />
      </a>
      <AccountSwitcher />
      <div className="pfo-top-end">
        <PageSearch />
        <a className="pfo-personal" href="/home">
          <ArrowLeft size={14} aria-hidden="true" />
          <span>{t('backToPersonal')}</span>
        </a>
        <ButtonLink tone="quiet" size="sm" href={SUPPORT_HREF} aria-label={t('helpSupport')}>
          <CircleHelp size={18} aria-hidden="true" />
        </ButtonLink>
        {account}
      </div>
    </header>
  );
}
