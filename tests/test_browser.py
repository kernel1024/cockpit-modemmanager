"""Optional browser smoke tests: requires Python Playwright and Chromium.
Uses a mock Cockpit D-Bus adapter; cannot send real SMS/USSD.
"""
from pathlib import Path
import shutil
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1]
ui = root / 'ui'
html = (ui / 'index.html').read_text()
html = html.replace('<script src="../base1/cockpit.js"></script>', '<script>'+(root/'tests/mock-cockpit.js').read_text()+'</script>')
for name in ['modem','app']:
    html=html.replace(f'<script src="{name}.js" defer></script>','')
html=html.replace('<link rel="stylesheet" href="style.css">','<style>'+(ui/'style.css').read_text()+'</style>')
html=html.replace('</body>','<script>'+(ui/'modem.js').read_text()+'\n'+(ui/'app.js').read_text()+'</script></body>')
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=shutil.which('chromium') or None,args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':1100,'height':850})
    errors=[]
    page.on('pageerror',lambda e: errors.append(str(e)))
    page.on('dialog',lambda d:d.accept())
    page.set_content(html)
    expect(page.locator('#state')).to_have_text('Connected')
    expect(page.locator('#quality')).to_have_text('78%')
    expect(page.locator('#signal')).to_contain_text('-87 dBm')
    expect(page.locator('#bearers')).to_contain_text('192.0.2.10')
    page.locator('#signal-on').click()
    expect(page.locator('#signal-note')).to_contain_text('5 seconds')
    page.locator('[data-tab=sms]').click()
    expect(page.locator('#messages')).to_contain_text('Welcome! <img')
    expect(page.locator('#messages img')).to_have_count(0)
    page.locator('#number').fill('+31123456789')
    page.locator('#message').fill('Test, 世界\nline two')
    page.locator('#send-sms').click()
    expect(page.locator('#messages')).to_contain_text('Test, 世界')
    expect(page.locator('#messages')).to_contain_text('Sent')
    expect(page.locator('#message')).to_have_value('')
    page.locator('#sms-filter').select_option('incoming')
    expect(page.locator('#sms-count')).to_have_text('1 of 2 messages')
    expect(page.locator('#messages')).not_to_contain_text('Test, 世界')
    page.locator('#sms-filter').select_option('outgoing')
    expect(page.locator('#messages')).to_contain_text('Test, 世界')
    expect(page.locator('#messages')).not_to_contain_text('Welcome!')
    page.locator('#sms-group').click()
    expect(page.locator('.sms-group-heading')).to_have_text('+31123456789 (1)')
    page.locator('#sms-group').click()
    page.locator('#sms-filter').select_option('all')
    page.locator('.message').filter(has_text='Test, 世界').get_by_role('button',name='Delete').click()
    expect(page.locator('#sms-count')).to_have_text('1 message')
    page.locator('[data-tab=ussd]').click()
    page.locator('#ussd-input').fill('*100#')
    page.locator('#ussd-send').click()
    expect(page.locator('#ussd-state')).to_have_text('Waiting for reply')
    expect(page.locator('#ussd-log')).to_contain_text('Test menu')
    page.locator('#ussd-input').fill('1')
    page.locator('#ussd-send').click()
    expect(page.locator('#ussd-state')).to_have_text('Idle')
    expect(page.locator('#ussd-log')).to_contain_text('Test response')
    page.locator('#ussd-input').fill('*100#')
    page.locator('#ussd-send').click()
    expect(page.locator('#ussd-cancel')).to_be_enabled()
    page.locator('#ussd-cancel').click()
    expect(page.locator('#ussd-state')).to_have_text('Idle')
    page.locator('#modems').select_option(index=1)
    expect(page.locator('#ussd-state')).to_have_text('Unavailable')
    expect(page.locator('#ussd-send')).to_be_disabled()
    page.locator('[data-tab=sms]').click()
    expect(page.locator('#send-sms')).to_be_disabled()
    expect(page.locator('#messages')).not_to_contain_text('Welcome!')
    page.locator('[data-tab=status]').click()
    expect(page.locator('#quality')).to_have_text('45%')
    page.locator('#modems').select_option(index=0)
    expect(page.locator('#quality')).to_have_text('78%')
    page.emulate_media(color_scheme='dark')
    page.screenshot(path='/tmp/cockpit-modemmanager-preview.png')
    page.evaluate('window.mockFailure=true')
    page.locator('#refresh').click()
    expect(page.locator('#error')).to_contain_text('Simulated D-Bus failure')
    expect(page.locator('#content')).to_be_hidden()
    page.evaluate('window.mockFailure=false')
    page.locator('#refresh').click()
    expect(page.locator('#content')).to_be_visible()
    expect(page.locator('#error')).to_be_hidden()
    # Add a second incoming message and an outgoing message via the mock.
    page.evaluate("""() => {
      const root=MM.root, modem=root+'/Modem/0', i=MM.iface;
      for (const [id,number,state] of [[90,'Test Mobile',3],[91,'+31123456789',5]]) {
        const path=root+'/SMS/'+id;
        window.mockObjects[path]={[i.sms]:{State:state,Number:number,Text:'Bulk test '+id}};
        window.mockObjects[modem][i.messaging].Messages.push(path);
      }
      const other=root+'/SMS/92';
      window.mockObjects[other]={[i.sms]:{State:3,Number:'Other modem',Text:'Keep me'}};
      window.mockObjects[root+'/Modem/1'][i.messaging]={Messages:[other]};
    }""")
    page.locator('#refresh').click()
    page.locator('[data-tab=sms]').click()
    expect(page.locator('#sms-count')).to_have_text('3 messages')
    page.locator('#sms-group').click()
    expect(page.locator('.sms-group-heading').filter(has_text='Test Mobile')).to_have_text('Test Mobile (2)')
    page.locator('#sms-filter').select_option('outgoing')
    expect(page.locator('#sms-count')).to_have_text('1 of 3 messages')
    page.locator('#sms-delete-all').click()
    expect(page.locator('#notice')).to_have_text('Deleted 3 of 3 messages.')
    expect(page.locator('#sms-delete-all')).to_be_disabled()
    page.locator('#modems').select_option(index=1)
    page.locator('#sms-filter').select_option('all')
    expect(page.locator('#messages')).to_contain_text('Keep me')
    page.locator('[data-tab=status]').click()
    page.locator('#modems').select_option(index=0)
    expect(page.locator('#restart-radio')).to_be_enabled()
    page.locator('#restart-radio').click()
    expect(page.locator('#notice')).to_contain_text('Radio disable/enable completed')
    expect(page.locator('#reboot-modem')).to_be_enabled()
    page.locator('#reboot-modem').click()
    expect(page.locator('#notice')).to_contain_text('Modem reset request completed')
    expect(page.locator('#restart-radio')).to_be_enabled()
    calls=page.evaluate('window.mockMaintenance')
    assert len(calls)==2 and all(c['options']['superuser']=='require' for c in calls)
    assert '--unit=cockpit-modemmanager-maintenance-0' in calls[0]['args']
    assert calls[1]['args'][-1]=='--reset'
    page.evaluate('window.mockMaintenanceFailure=true')
    page.locator('#restart-radio').click()
    expect(page.locator('#error')).to_contain_text('Simulated maintenance failure')
    expect(page.locator('#restart-radio')).to_be_enabled()
    page.evaluate("window.mockObjects[MM.root+'/Modem/0'][MM.iface.modem].State=3")
    page.locator('#refresh').click()
    expect(page.locator('#state')).to_have_text('Disabled')
    expect(page.locator('#restart-radio')).to_be_disabled()
    expect(page.locator('#reboot-modem')).to_be_enabled()
    assert not errors, errors
    browser.close()
print('Browser smoke tests passed: status, signals, SMS, USSD, modem switching, unsupported features and recovery.')
