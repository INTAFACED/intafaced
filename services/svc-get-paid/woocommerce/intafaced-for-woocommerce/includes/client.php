<?php
/**
 * The seller's side of INTAFACED over HTTP: make, read and end an order. This key can never move money.
 *
 * @package Intafaced
 */

namespace Intafaced;

defined( 'ABSPATH' ) || exit;

/** It gave no answer, or one we don't understand. Ask again later. */
final class Unreachable extends \RuntimeException {}

/** It understood us and said no. */
final class Refused extends \RuntimeException {

	/** @var string */
	public $why;

	public function __construct( string $why, string $message ) {
		parent::__construct( $message );
		$this->why = $why;
	}
}

final class Client {

	const CURRENCY = 'USD';
	const ORDERS   = '/api/get-paid/v1/open/shop/orders';
	const STATES   = array( 'open', 'busy', 'received', 'paid', 'over' );

	/** @var string */
	private $address;
	/** @var string */
	private $wallet;
	/** @var string */
	private $key;
	/** @var int */
	private $timeout;

	private function __construct( string $address, string $wallet, string $key, int $timeout ) {
		$this->address = $address;
		$this->wallet  = $wallet;
		$this->key     = $key;
		$this->timeout = $timeout;
	}

	public static function saved( int $timeout = 15 ): self {
		$settings = (array) get_option( 'woocommerce_' . GATEWAY . '_settings', array() );
		$address  = (string) ( $settings['address'] ?? '' );
		$wallet   = (string) ( $settings['wallet'] ?? '' );
		$key      = (string) get_option( SECRET, '' );
		if ( '' === $address || '' === $wallet || '' === $key ) {
			throw new Unreachable( 'The address, the wallet or the key is not set.' );
		}
		return new self( $address, $wallet, $key, $timeout );
	}

	/** https, or http on this machine while testing. */
	public static function allowed( string $url ): bool {
		$parts = wp_parse_url( $url );
		$host  = $parts['host'] ?? '';
		$local = 'http' === ( $parts['scheme'] ?? '' ) && in_array( $host, array( 'localhost', '127.0.0.1' ), true );
		return '' !== $host && ( 'https' === ( $parts['scheme'] ?? '' ) || $local ) && ! isset( $parts['user'] ) && ! isset( $parts['pass'] );
	}

	/**
	 * What the signature of a message is made with. It comes from the one key, so there is no second secret to copy.
	 */
	public static function message_secret(): string {
		$key = (string) get_option( SECRET, '' );
		return '' === $key ? '' : hash( 'sha256', "get-paid:hook:$key" );
	}

	/**
	 * Where the customer pays. The wallet comes from this shop's own settings, never from an answer: the page refuses to go on when it
	 * is told another one.
	 */
	public function page( string $code ): string {
		return "{$this->address}/pay/$code#to={$this->wallet}";
	}

	/** `$body` is the stored text, so a repeat is the same request to the byte and gives the same order back. */
	public function create( string $body ): array {
		$asked = json_decode( $body, true );
		return self::order( $this->call( 'POST', '', $body ), $asked['order'], $asked['amount'] );
	}

	public function read( string $reference, string $amount ): array {
		return self::order( $this->call( 'GET', '/' . rawurlencode( $reference ) ), $reference, $amount );
	}

	/** Nobody can pay it any more. Refused when somebody has, or is paying right now. */
	public function end( string $reference, string $amount ): array {
		return self::order( $this->call( 'POST', '/' . rawurlencode( $reference ) . '/end', '{}' ), $reference, $amount );
	}

	/** Whether the key is known there. It asks for an order that no shop has. */
	public function check(): void {
		try {
			$this->call( 'GET', '/connection-check' );
		} catch ( Refused $e ) {
			if ( Orders::NOT_FOUND !== $e->why ) {
				throw $e;
			}
		}
	}

	private function call( string $method, string $path, ?string $body = null ): array {
		$response = wp_remote_request(
			$this->address . self::ORDERS . $path,
			array(
				'method'              => $method,
				'timeout'             => $this->timeout,
				// Another address must never get our key.
				'redirection'         => 0,
				'limit_response_size' => 2 * MB_IN_BYTES,
				'headers'             => array( 'x-get-paid-shop-key' => $this->key ) + ( null === $body ? array() : array( 'Content-Type' => 'application/json' ) ),
				'body'                => $body,
			)
		);
		if ( is_wp_error( $response ) ) {
			throw new Unreachable( 'INTAFACED does not answer: ' . $response->get_error_message() );
		}
		$status = (int) wp_remote_retrieve_response_code( $response );
		$answer = json_decode( wp_remote_retrieve_body( $response ), true );
		if ( $status >= 200 && $status < 300 && is_array( $answer ) ) {
			return $answer;
		}
		$why = is_array( $answer ) ? ( $answer['error']['code'] ?? $answer['code'] ?? null ) : null;
		if ( $status >= 500 || 429 === $status || ! is_string( $why ) ) {
			throw new Unreachable( "INTAFACED does not answer as expected (status $status" . ( is_string( $why ) ? ", $why" : '' ) . ').' );
		}
		$said = $answer['error']['message'] ?? $answer['message'] ?? null;
		throw new Refused( $why, is_string( $said ) ? $said : $why );
	}

	/**
	 * Checks everything we use, so that nothing half understood reaches an order, and that it is the order and the amount we asked for.
	 * Gives `reference`, `code`, `state`, `version`, `amount`, `received`, `returned`, `before` and `transaction`.
	 */
	private static function order( array $o, string $reference, string $amount ): array {
		$like  = static function ( $value, string $pattern ): bool {
			return is_string( $value ) && 1 === preg_match( $pattern, $value );
		};
		$valid = is_string( $o['order'] ?? null ) && $like( $o['code'] ?? null, '/^[0-9A-Za-z_-]{6,80}\z/' )
			&& in_array( $o['state'] ?? null, self::STATES, true ) && is_int( $o['version'] ?? null ) && $o['version'] >= 0
			&& is_string( $o['dueAt'] ?? null ) && false !== strtotime( $o['dueAt'] );
		$now   = array();
		if ( $valid ) {
			foreach ( array(
				'amount'    => 'amount',
				'received'  => 'received',
				'givenBack' => 'returned',
			) as $theirs => $ours ) {
				$now[ $ours ] = Amount::clean( $o[ $theirs ] ?? '0' );
				$valid        = $valid && null !== $now[ $ours ];
			}
		}
		if ( ! $valid ) {
			throw new Unreachable( 'INTAFACED gave an answer we do not understand.' );
		}
		if ( $o['order'] !== $reference || 0 !== Amount::compare( $now['amount'], $amount ) ) {
			throw new Unreachable( 'INTAFACED answered with another order.' );
		}
		if ( 'paid' === $o['state'] && -1 === Amount::compare( $now['received'], $now['amount'] ) ) {
			throw new Unreachable( 'INTAFACED calls an order paid whose amount has not arrived.' );
		}
		return $now + array(
			'reference'   => $reference,
			'code'        => $o['code'],
			'state'       => $o['state'],
			'version'     => $o['version'],
			'before'      => strtotime( $o['dueAt'] ),
			'transaction' => $like( $o['transaction']['hash'] ?? $o['transaction'] ?? null, '/^0x[0-9a-f]{64}\z/i' ) ? ( $o['transaction']['hash'] ?? $o['transaction'] ) : '',
		);
	}
}
