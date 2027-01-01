<?php
/**
 * The way to pay, and its settings.
 *
 * @package Intafaced
 */

namespace Intafaced;

defined( 'ABSPATH' ) || exit;

final class Gateway extends \WC_Payment_Gateway {

	public function __construct() {
		$this->id                 = GATEWAY;
		$this->method_title       = 'INTAFACED';
		$this->method_description = __( 'Customers pay in digital dollars, straight into your own wallet, and the order turns to paid by itself. You send refunds in INTAFACED, so WooCommerce has no refund button for them.', 'intafaced-for-woocommerce' );
		$this->title              = self::name();
		$this->description        = self::about();
		$this->has_fields         = false;
		// No 'refunds': this plugin can't move money.
		$this->supports = array( 'products' );
		$this->init_form_fields();
		$this->init_settings();
		add_action( 'woocommerce_update_options_payment_gateways_' . $this->id, array( $this, 'process_admin_options' ) );
	}

	public static function name(): string {
		return __( 'Digital dollars', 'intafaced-for-woocommerce' );
	}

	/** The payment page asks for the end of the wallet before a large payment. It counts only if the customer has it from the shop itself. */
	public static function about(): string {
		$settings = (array) get_option( 'woocommerce_' . GATEWAY . '_settings', array() );
		$wallet   = (string) ( $settings['wallet'] ?? '' );
		$text     = __( 'You pay from your own wallet or account on the next page.', 'intafaced-for-woocommerce' );
		/* translators: %s: the last six characters of the shop's wallet */
		return '' === $wallet ? $text : $text . ' ' . sprintf( __( 'This shop’s wallet ends in %s.', 'intafaced-for-woocommerce' ), substr( $wallet, -6 ) );
	}

	public function init_form_fields() {
		$this->form_fields = array(
			'enabled' => array(
				'title'   => __( 'Use it', 'intafaced-for-woocommerce' ),
				'type'    => 'checkbox',
				'label'   => __( 'Offer this way to pay at checkout', 'intafaced-for-woocommerce' ),
				'default' => 'no',
			),
			'address' => array(
				'title'       => __( 'Address', 'intafaced-for-woocommerce' ),
				'type'        => 'text',
				'description' => __( 'INTAFACED shows all three when you connect a shop. Copy them here. A new address needs the key again.', 'intafaced-for-woocommerce' ),
				'default'     => '',
			),
			'wallet'  => array(
				'title'       => __( 'Your wallet', 'intafaced-for-woocommerce' ),
				'type'        => 'text',
				'description' => __( 'Where the money goes. The payment page refuses any other wallet.', 'intafaced-for-woocommerce' ),
				'default'     => '',
			),
			'key'     => array(
				'title'       => __( 'Key', 'intafaced-for-woocommerce' ),
				'type'        => 'secret',
				'description' => __( 'It can ask for payments and read them. It can never move money.', 'intafaced-for-woocommerce' ),
			),
			'minutes' => array(
				'title'             => __( 'Minutes to pay', 'intafaced-for-woocommerce' ),
				'type'              => 'number',
				'description'       => __( 'From 15 to 4320 (3 days). After that an unpaid order is cancelled.', 'intafaced-for-woocommerce' ),
				'default'           => '60',
				'custom_attributes' => array(
					'min'  => '15',
					'max'  => '4320',
					'step' => '1',
				),
			),
		);
	}

	/** An empty box that says whether something is saved, never what. */
	public function generate_secret_html( $key, $data ) {
		$field = $this->get_field_key( $key );
		$saved = '' !== (string) get_option( SECRET, '' );
		ob_start();
		?>
		<tr valign="top">
			<th scope="row" class="titledesc"><label for="<?php echo esc_attr( $field ); ?>"><?php echo esc_html( $data['title'] ); ?></label></th>
			<td class="forminp">
				<input class="input-text regular-input" type="password" name="<?php echo esc_attr( $field ); ?>" id="<?php echo esc_attr( $field ); ?>" value="" autocomplete="new-password"
					placeholder="<?php echo $saved ? esc_attr__( 'Saved. Leave empty to keep it.', 'intafaced-for-woocommerce' ) : ''; ?>" />
				<p class="description"><?php echo esc_html( $data['description'] ); ?></p>
			</td>
		</tr>
		<?php
		return ob_get_clean();
	}

	/** So that the key never gets into the settings. The real value is read in process_admin_options(). */
	public function validate_secret_field( $key, $value ) {
		return '';
	}

	public function validate_address_field( $key, $value ) {
		$address = rtrim( trim( (string) $value ), '/' );
		if ( '' !== $address && ( ! Client::allowed( $address ) || preg_match( '/[?#\s]/', $address ) ) ) {
			throw new \Exception( esc_html__( 'The address must start with https://. It was not saved.', 'intafaced-for-woocommerce' ) );
		}
		return $address;
	}

	public function validate_wallet_field( $key, $value ) {
		$wallet = strtolower( trim( (string) $value ) );
		if ( '' !== $wallet && ! preg_match( '/^0x[0-9a-f]{40}\z/', $wallet ) ) {
			throw new \Exception( esc_html__( 'A wallet starts with 0x and has 42 characters. It was not saved.', 'intafaced-for-woocommerce' ) );
		}
		return $wallet;
	}

	public function validate_minutes_field( $key, $value ) {
		if ( ! preg_match( '/^\d{1,4}\z/', (string) $value ) || $value < 15 || $value > 4320 ) {
			throw new \Exception( esc_html__( 'Minutes to pay must be a whole number from 15 to 4320. It was not saved.', 'intafaced-for-woocommerce' ) );
		}
		return (string) (int) $value;
	}

	/** WooCommerce has checked the nonce and that this person may change the shop's settings. */
	public function process_admin_options() {
		$before  = $this->get_option( 'address' );
		$posted  = $this->get_post_data();
		$changed = parent::process_admin_options();
		foreach ( $this->get_errors() as $error ) {
			\WC_Admin_Settings::add_error( $error );
		}
		$given = $posted[ $this->get_field_key( 'key' ) ] ?? '';
		$given = is_string( $given ) ? trim( wp_unslash( $given ) ) : '';
		if ( '' !== $given ) {
			update_option( SECRET, $given, false );
		} elseif ( $this->get_option( 'address' ) !== $before ) {
			// Otherwise somebody who may change settings, but doesn't know the key, could have it sent to an address of their own.
			delete_option( SECRET );
		}
		Hooks::schedule();
		$this->connect();
		return $changed;
	}

	private function connect(): void {
		if ( $this->needs_setup() ) {
			\WC_Admin_Settings::add_error( __( 'Not connected yet: enter the address, your wallet and the key.', 'intafaced-for-woocommerce' ) );
			return;
		}
		try {
			Client::saved()->check();
		} catch ( \RuntimeException $e ) {
			/* translators: %s: reason */
			\WC_Admin_Settings::add_error( sprintf( __( 'Not connected: %s', 'intafaced-for-woocommerce' ), $e->getMessage() ) );
			return;
		}
		\WC_Admin_Settings::add_message( __( 'Connected. Customers can pay, and orders turn to paid by themselves.', 'intafaced-for-woocommerce' ) );
	}

	public function admin_options() {
		parent::admin_options();
		$last = (int) get_option( Hooks::LAST_MESSAGE, 0 );
		echo '<p>';
		if ( $last > 0 ) {
			/* translators: %s: time span */
			echo esc_html( sprintf( __( 'Last signed message: %s ago.', 'intafaced-for-woocommerce' ), human_time_diff( $last ) ) );
		} else {
			/* translators: %s: address */
			echo esc_html( sprintf( __( 'No signed message has arrived yet. They come to %s after the first payment.', 'intafaced-for-woocommerce' ), rest_url( 'intafaced/v1/message' ) ) );
		}
		echo '</p>';
		if ( Client::CURRENCY !== get_woocommerce_currency() ) {
			/* translators: %s: currency */
			echo '<p><strong>' . esc_html( sprintf( __( 'Your prices are in %s. Only US dollars can be paid this way, so customers don’t see it.', 'intafaced-for-woocommerce' ), get_woocommerce_currency() ) ) . '</strong></p>';
		}
	}

	public function needs_setup() {
		return '' === $this->get_option( 'address' ) || '' === $this->get_option( 'wallet' ) || '' === (string) get_option( SECRET, '' );
	}

	public function is_available() {
		return parent::is_available() && ! $this->needs_setup() && Client::CURRENCY === get_woocommerce_currency();
	}

	/** WooCommerce shows the message of what this throws to the customer, in both kinds of checkout. */
	public function process_payment( $order_id ) {
		$order = wc_get_order( $order_id );
		$url   = Orders::start( (int) $order_id, (int) $this->get_option( 'minutes', '60' ), $this->get_return_url( $order ) );
		return array(
			'result'   => 'success',
			'redirect' => $url,
		);
	}
}
