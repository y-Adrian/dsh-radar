    function BoardIcon(props) {
      const size = typeof props.size === 'number' ? props.size : 18
      const active = props.active === true
      return h('svg', {
        viewBox: '0 0 20 20',
        width: size,
        height: size,
        'aria-hidden': true,
        style: { display: 'block' },
      },
      h('rect', { x: 3, y: 3, width: 14, height: 3, rx: 1.2, fill: 'currentColor', opacity: active ? 1 : 0.85 }),
      h('rect', { x: 3, y: 8.5, width: 14, height: 3, rx: 1.2, fill: 'currentColor', opacity: 0.7 }),
      h('rect', { x: 3, y: 14, width: 8, height: 3, rx: 1.2, fill: 'currentColor', opacity: 0.5 }),
      )
    }
